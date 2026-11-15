import { toOutline, type AnyBlock } from "./blocks";

export type ExportFormat = "pdf" | "docx" | "md";

/** "Q3 plan / draft" → "Q3 plan - draft" (safe on every OS). */
const fileName = (title: string, ext: string) =>
  `${
    title
      .replace(/[\\/:*?"<>|]+/g, "-")
      .trim()
      .slice(0, 120) || "Untitled"
  }.${ext}`;

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download: name,
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Download a note. Word and PDF exporters load only when used (they're large). */
export async function exportNote(
  format: ExportFormat,
  {
    title,
    emoji,
    blocks,
    markdown,
  }: {
    title: string;
    emoji: string | null;
    blocks: unknown[];
    markdown: () => string;
  },
) {
  const heading = emoji ? `${emoji} ${title}` : title;
  if (format === "md")
    return download(
      new Blob([`# ${heading}\n\n${markdown()}`], {
        type: "text/markdown;charset=utf-8",
      }),
      fileName(title, "md"),
    );
  const outline = toOutline(blocks as AnyBlock[]);
  if (format === "docx") {
    const { toDocx } = await import("./docx");
    return download(await toDocx(heading, outline), fileName(title, "docx"));
  }
  const { toPdf } = await import("./pdf");
  return download(await toPdf(heading, outline), fileName(title, "pdf"));
}
