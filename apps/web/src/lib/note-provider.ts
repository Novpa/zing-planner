"use client";

import * as Y from "yjs";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { getSocket, type OrbitSocket } from "./socket";
import { whenCreated } from "./notes";

/** connecting → (synced | offline); "missing" when the note doesn't exist or isn't visible. */
export type NoteSyncStatus = "connecting" | "synced" | "offline" | "missing";

const bytes = (data: ArrayBuffer | Uint8Array) => (data instanceof Uint8Array ? data : new Uint8Array(data));

/**
 * Connects a Yjs document to a note's live session on the API (lib/notes-collab.ts there), over the app's
 * Socket.IO connection. BlockNote reads `awareness` for the coloured cursors. Re-joins after reconnects;
 * edits made while offline sync when the connection is back.
 */
export class NoteProvider {
  readonly awareness: awarenessProtocol.Awareness;
  status: NoteSyncStatus = "connecting";
  private socket: OrbitSocket;
  private listeners = new Set<(status: NoteSyncStatus) => void>();
  private joined = false;
  private destroyed = false;

  constructor(
    private noteId: string,
    readonly doc: Y.Doc,
  ) {
    this.awareness = new awarenessProtocol.Awareness(doc);
    this.socket = getSocket();
    doc.on("update", this.onDocUpdate);
    this.awareness.on("update", this.onAwarenessUpdate);
    this.socket.on("connect", this.join);
    this.socket.on("disconnect", this.onDisconnect);
    this.socket.on("note:sync", this.onSync);
    this.socket.on("note:awareness", this.onAwareness);
    if (this.socket.connected) void this.join();
    else this.setStatus("offline");
  }

  onStatus(fn: (status: NoteSyncStatus) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private setStatus(status: NoteSyncStatus) {
    if (this.status === status) return;
    this.status = status;
    this.listeners.forEach((fn) => fn(status));
  }

  private join = async () => {
    await whenCreated(this.noteId); // a brand-new note must exist before we can join it
    if (this.destroyed) return;
    this.setStatus("connecting");
    const result = await this.socket
      .timeout(10_000)
      .emitWithAck("note:join", { noteId: this.noteId })
      .catch(() => null);
    if (this.destroyed) return;
    if (!result?.ok) return this.setStatus(result ? "missing" : "offline");
    this.joined = true;
    // Tell the server what we have (it replies with what we're missing) and where our cursor is.
    const encoder = encoding.createEncoder();
    syncProtocol.writeSyncStep1(encoder, this.doc);
    this.socket.emit("note:sync", {
      noteId: this.noteId,
      message: encoding.toUint8Array(encoder),
    });
    if (this.awareness.getLocalState()) {
      this.socket.emit("note:awareness", {
        noteId: this.noteId,
        update: awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
      });
    }
  };

  private onDisconnect = () => {
    this.joined = false;
    // Everyone else's cursor is stale now.
    const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID);
    awarenessProtocol.removeAwarenessStates(this.awareness, others, this);
    if (!this.destroyed) this.setStatus("offline");
  };

  private onSync = ({ noteId, message }: { noteId: string; message: Uint8Array }) => {
    if (noteId !== this.noteId) return;
    const encoder = encoding.createEncoder();
    const type = syncProtocol.readSyncMessage(decoding.createDecoder(bytes(message)), encoder, this.doc, this);
    if (encoding.length(encoder) > 0)
      this.socket.emit("note:sync", {
        noteId,
        message: encoding.toUint8Array(encoder),
      });
    if (type === syncProtocol.messageYjsSyncStep2) this.setStatus("synced"); // the server answered our state: up to date
  };

  private onAwareness = ({ noteId, update }: { noteId: string; update: Uint8Array }) => {
    if (noteId === this.noteId) awarenessProtocol.applyAwarenessUpdate(this.awareness, bytes(update), this);
  };

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this || !this.joined) return; // offline edits are sent by the next sync step
    const encoder = encoding.createEncoder();
    syncProtocol.writeUpdate(encoder, update);
    this.socket.emit("note:sync", {
      noteId: this.noteId,
      message: encoding.toUint8Array(encoder),
    });
  };

  private onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === this || !this.joined) return;
    const changed = [...added, ...updated, ...removed].filter((id) => id === this.doc.clientID);
    if (changed.length)
      this.socket.emit("note:awareness", {
        noteId: this.noteId,
        update: awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed),
      });
  };

  destroy() {
    this.destroyed = true;
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "local");
    if (this.joined) this.socket.emit("note:leave", { noteId: this.noteId });
    this.joined = false;
    this.socket.off("connect", this.join);
    this.socket.off("disconnect", this.onDisconnect);
    this.socket.off("note:sync", this.onSync);
    this.socket.off("note:awareness", this.onAwareness);
    this.doc.off("update", this.onDocUpdate);
    this.awareness.off("update", this.onAwarenessUpdate);
    this.awareness.destroy();
    this.listeners.clear();
  }
}
