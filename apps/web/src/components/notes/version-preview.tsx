"use client";

import { useEffect, useMemo } from "react";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { withCollaboration } from "@blocknote/core/yjs";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import "./note-editor.css";
import { NOTE_FRAGMENT } from "@orbit/shared";
import { useMediaQuery } from "@/lib/use-media-query";
import { noteSchema } from "./note-editor";

/** An old version of a note, shown read-only the way the editor shows it. */
export default function VersionPreview({ ydoc }: { ydoc: string }) {
  const dark = useMediaQuery("(prefers-color-scheme: dark)");
  const doc = useMemo(() => {
    const d = new Y.Doc();
    const bytes = Uint8Array.from(atob(ydoc), (c) => c.charCodeAt(0));
    if (bytes.length) Y.applyUpdate(d, bytes);
    return d;
  }, [ydoc]);
  useEffect(() => () => doc.destroy(), [doc]);
  // Not connected to anyone: the awareness only satisfies the collaboration setup.
  const provider = useMemo(() => ({ awareness: new Awareness(doc) }), [doc]);
  const editor = useCreateBlockNote(
    withCollaboration({
      schema: noteSchema,
      collaboration: { provider, fragment: doc.getXmlFragment(NOTE_FRAGMENT), user: { name: "", color: "#888" } },
    }),
    [provider],
  );
  return <BlockNoteView editor={editor} editable={false} theme={dark ? "dark" : "light"} className="zing-note" />;
}
