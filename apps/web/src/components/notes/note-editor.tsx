"use client";

import { useEffect, useMemo, useState } from "react";
import * as Y from "yjs";
import { BlockNoteSchema, defaultInlineContentSpecs, filterSuggestionItems } from "@blocknote/core";
import { withCollaboration } from "@blocknote/core/yjs";
import { createReactInlineContentSpec, SuggestionMenuController, useCreateBlockNote, type DefaultReactSuggestionItem } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import "./note-editor.css";
import { NOTE_FRAGMENT, NOTE_IMAGE_MAX_BYTES, NOTE_IMAGE_TYPES, type PublicUser } from "@orbit/shared";
import { api } from "@/lib/api";
import { NoteProvider, type NoteSyncStatus } from "@/lib/note-provider";
import { useMediaQuery } from "@/lib/use-media-query";

/** "@Name" chip: a teammate mentioned in a note. */
const Mention = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: { userId: { default: "" }, name: { default: "Someone" } },
    content: "none",
  },
  {
    render: ({ inlineContent }) => (
      <span className="rounded bg-accent/10 px-1 font-medium text-accent" data-user-id={inlineContent.props.userId}>
        @{inlineContent.props.name}
      </span>
    ),
  },
);

export const noteSchema = BlockNoteSchema.create({
  inlineContentSpecs: { ...defaultInlineContentSpecs, mention: Mention },
});
export type NoteEditorInstance = ReturnType<typeof useNoteEditor>;
export type NoteBlocks = NoteEditorInstance["document"];

function useNoteEditor(noteId: string, provider: NoteProvider, me: { name: string; color: string }) {
  return useCreateBlockNote(
    withCollaboration({
      schema: noteSchema,
      collaboration: {
        provider,
        fragment: provider.doc.getXmlFragment(NOTE_FRAGMENT),
        user: me,
        showCursorLabels: "activity",
      },
      uploadFile: async (file: File) => {
        if (!(NOTE_IMAGE_TYPES as readonly string[]).includes(file.type)) throw new Error("Images only (PNG, JPEG, GIF or WebP)");
        if (file.size > NOTE_IMAGE_MAX_BYTES) throw new Error("Images can be up to 4 MB");
        return (
          await api<{ url: string }>(`/notes/${noteId}/images`, {
            method: "POST",
            body: file,
            headers: { "Content-Type": file.type },
          })
        ).url;
      },
    }),
    [provider],
  );
}

/**
 * The Notion-style editor for one note: "/" for blocks, drag handles, Markdown shortcuts, "@" to mention.
 * Live: everyone with the note open edits the same document and sees each other's cursors.
 */
export default function NoteEditor({
  noteId,
  me,
  people,
  onEditor,
  onStatus,
  onPresence,
}: {
  noteId: string;
  me: PublicUser;
  people: PublicUser[];
  onEditor?: (editor: NoteEditorInstance | null) => void;
  onStatus?: (status: NoteSyncStatus) => void;
  /** Others editing right now (from their cursors). */
  onPresence?: (names: { name: string; color: string }[]) => void;
}) {
  const dark = useMediaQuery("(prefers-color-scheme: dark)");
  // One document + connection per note; torn down when you leave the note.
  const provider = useMemo(() => new NoteProvider(noteId, new Y.Doc()), [noteId]);
  useEffect(() => {
    provider.connect();
    return () => provider.disconnect();
  }, [provider]);
  const editor = useNoteEditor(noteId, provider, {
    name: me.name,
    color: me.avatarColor,
  });

  const [, setTick] = useState(0);
  useEffect(() => {
    onStatus?.(provider.status);
    return provider.onStatus((s) => {
      onStatus?.(s);
      setTick((t) => t + 1);
    });
  }, [provider, onStatus]);

  useEffect(() => {
    const report = () => {
      const others = [...provider.awareness.getStates().entries()]
        .filter(([id, state]) => id !== provider.doc.clientID && state.user)
        .map(([, state]) => state.user as { name: string; color: string });
      onPresence?.(others);
    };
    report();
    provider.awareness.on("change", report);
    return () => provider.awareness.off("change", report);
  }, [provider, onPresence]);

  useEffect(() => {
    onEditor?.(editor);
    return () => onEditor?.(null);
  }, [editor, onEditor]);

  const mentionItems = (query: string): DefaultReactSuggestionItem[] =>
    filterSuggestionItems(
      people
        .filter((p) => p.id !== me.id)
        .map((p) => ({
          title: p.name,
          subtext: p.email,
          onItemClick: () => {
            editor.insertInlineContent([{ type: "mention", props: { userId: p.id, name: p.name } }, " "]);
            // Let them know (the API skips people who can't see this note, and repeats within 10 minutes).
            api(`/notes/${noteId}/mentions`, {
              method: "POST",
              json: { userId: p.id },
            }).catch(() => {});
          },
        })),
      query,
    );

  return (
    <BlockNoteView editor={editor} theme={dark ? "dark" : "light"} className="orbit-note">
      <SuggestionMenuController triggerCharacter="@" getItems={async (query) => mentionItems(query)} />
    </BlockNoteView>
  );
}
