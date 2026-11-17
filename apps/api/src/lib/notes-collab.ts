import * as Y from "yjs";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { NOTE_FRAGMENT } from "@orbit/shared";
import { prisma } from "./prisma";
import { asSystem } from "./tenant";
import { queueGoogleJob } from "../services/google-calendar.service";

/**
 * Live note editing. Each open note has one in-memory Yjs document here; people's edits (Yjs sync
 * messages) and cursors (awareness updates) are relayed to everyone else editing it, and the document is
 * saved to `Note.ydoc` shortly after changes and when the last person leaves.
 *
 * Transport-agnostic: Socket.IO (lib/realtime.ts) wires sockets in as `Peer`s; tests use fake peers.
 * The registry lives in this process, so all editors of a note must reach the same API instance
 * (true with one Railway instance; scaling out would need sticky routing per note or a shared Yjs backend).
 */
export interface Peer {
  id: string;
  userId: string;
  sendSync(message: Uint8Array): void;
  sendAwareness(update: Uint8Array): void;
}

interface Room {
  noteId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  peers: Map<string, Peer>;
  /** Awareness client ids each peer controls, so their cursor disappears when they leave. */
  clientIds: Map<string, Set<number>>;
  lastEditor: string | null;
  saveTimer: NodeJS.Timeout | null;
  dirty: boolean;
}

const SAVE_DEBOUNCE_MS = 2000;
const rooms = new Map<string, Room>();
/** Rooms still loading from the database, so two people opening at once share one room. */
const loading = new Map<string, Promise<Room>>();

/** Plain text of a BlockNote document, for search. */
export function docText(doc: Y.Doc) {
  const out: string[] = [];
  const walk = (node: Y.XmlElement | Y.XmlText | Y.XmlFragment | Y.XmlHook) => {
    if (node instanceof Y.XmlText) out.push(node.toString().replace(/<[^>]+>/g, ""));
    else if (node instanceof Y.XmlElement || node instanceof Y.XmlFragment) {
      node.toArray().forEach(walk);
      if (node instanceof Y.XmlElement && node.nodeName === "blockContainer") out.push("\n");
    }
  };
  walk(doc.getXmlFragment(NOTE_FRAGMENT));
  return out
    .join("")
    .replace(/\n{2,}/g, "\n")
    .trim()
    .slice(0, 200_000);
}

async function save(room: Room) {
  if (room.saveTimer) clearTimeout(room.saveTimer);
  room.saveTimer = null;
  if (!room.dirty) return;
  room.dirty = false;
  // Saves also run from timers and at shutdown; the room was only opened after checking the note is visible.
  await asSystem(() =>
    prisma.note.update({
      where: { id: room.noteId },
      data: {
        ydoc: Buffer.from(Y.encodeStateAsUpdate(room.doc)),
        text: docText(room.doc),
        updatedById: room.lastEditor ?? undefined,
      },
    }),
  )
    .then(() => queueGoogleJob({ type: "drive-note", noteId: room.noteId })) // refresh Drive copies (collapsed to one a minute)
    .catch((err) => {
      // Deleted meanwhile: nothing to save. Anything else: try again with the next change.
      if ((err as { code?: string }).code !== "P2025") {
        room.dirty = true;
        console.error(`[notes] saving ${room.noteId} failed`, err);
      }
    });
}

function scheduleSave(room: Room) {
  room.dirty = true;
  if (room.saveTimer) clearTimeout(room.saveTimer);
  room.saveTimer = setTimeout(() => void save(room), SAVE_DEBOUNCE_MS);
}

async function loadRoom(noteId: string): Promise<Room> {
  const note = await prisma.note.findUniqueOrThrow({
    where: { id: noteId },
    select: { ydoc: true },
  });
  const doc = new Y.Doc();
  if (note.ydoc) Y.applyUpdate(doc, new Uint8Array(note.ydoc));
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null); // the server itself has no cursor
  const room: Room = {
    noteId,
    doc,
    awareness,
    peers: new Map(),
    clientIds: new Map(),
    lastEditor: null,
    saveTimer: null,
    dirty: false,
  };

  // Relay every change to the other editors, and save soon.
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    const encoder = encoding.createEncoder();
    syncProtocol.writeUpdate(encoder, update);
    const message = encoding.toUint8Array(encoder);
    for (const peer of room.peers.values()) if (peer.id !== origin) peer.sendSync(message);
    scheduleSave(room);
  });
  awareness.on("update", ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    const changed = [...added, ...updated, ...removed];
    if (typeof origin === "string") {
      const owned = room.clientIds.get(origin);
      if (owned) {
        added.forEach((id) => owned.add(id));
        removed.forEach((id) => owned.delete(id));
      }
    }
    const update = awarenessProtocol.encodeAwarenessUpdate(awareness, changed);
    for (const peer of room.peers.values()) if (peer.id !== origin) peer.sendAwareness(update);
  });
  return room;
}

async function getRoom(noteId: string) {
  const open = rooms.get(noteId);
  if (open) return open;
  let pending = loading.get(noteId);
  if (!pending) {
    pending = loadRoom(noteId).then((room) => {
      rooms.set(noteId, room);
      return room;
    });
    pending.finally(() => loading.delete(noteId)).catch(() => {});
    loading.set(noteId, pending);
  }
  return pending;
}

/** Start editing: send the newcomer our state vector (they reply with what we're missing) and everyone's cursors. */
export async function joinNote(noteId: string, peer: Peer) {
  const room = await getRoom(noteId);
  room.peers.set(peer.id, peer);
  room.clientIds.set(peer.id, new Set());

  const encoder = encoding.createEncoder();
  syncProtocol.writeSyncStep1(encoder, room.doc);
  peer.sendSync(encoding.toUint8Array(encoder));
  const states = [...room.awareness.getStates().keys()];
  if (states.length) peer.sendAwareness(awarenessProtocol.encodeAwarenessUpdate(room.awareness, states));
}

/** A sync-protocol message from a peer (their step 1/step 2, or an edit). */
export function receiveSync(noteId: string, peerId: string, message: Uint8Array) {
  const room = rooms.get(noteId);
  const peer = room?.peers.get(peerId);
  if (!room || !peer) return;
  const encoder = encoding.createEncoder();
  const decoder = decoding.createDecoder(message);
  room.lastEditor = peer.userId;
  syncProtocol.readSyncMessage(decoder, encoder, room.doc, peer.id);
  // Step 1 from the client: answer with what it's missing.
  if (encoding.length(encoder) > 0) peer.sendSync(encoding.toUint8Array(encoder));
}

export function receiveAwareness(noteId: string, peerId: string, update: Uint8Array) {
  const room = rooms.get(noteId);
  if (!room?.peers.has(peerId)) return;
  awarenessProtocol.applyAwarenessUpdate(room.awareness, update, peerId);
}

/** Stop editing (closed the note or disconnected). The last one out saves and frees the room. */
export async function leaveNote(noteId: string, peerId: string) {
  const room = rooms.get(noteId);
  if (!room?.peers.has(peerId)) return;
  const owned = [...(room.clientIds.get(peerId) ?? [])];
  room.peers.delete(peerId);
  room.clientIds.delete(peerId);
  if (owned.length) awarenessProtocol.removeAwarenessStates(room.awareness, owned, "server");
  if (room.peers.size === 0) {
    rooms.delete(noteId);
    await save(room);
    room.awareness.destroy();
    room.doc.destroy();
  }
}

/** Leave every note this peer had open. */
export async function leaveAllNotes(peerId: string) {
  await Promise.all([...rooms.values()].filter((r) => r.peers.has(peerId)).map((r) => leaveNote(r.noteId, peerId)));
}

/** Save everything now (shutdown). */
export async function flushNotes() {
  await Promise.all([...rooms.values()].map(save));
}

/** For tests: whether a note currently has an open room. */
export const isNoteOpen = (noteId: string) => rooms.has(noteId);
