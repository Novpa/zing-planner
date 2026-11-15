/**
 * BlockNote's document → a small, format-neutral outline that the Word and PDF exporters both draw.
 * Unknown block types degrade to their text, so nothing silently disappears.
 */

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
}

export type ExportNode =
  | { kind: "heading"; level: 1 | 2 | 3; runs: Run[]; depth: number }
  | { kind: "paragraph"; runs: Run[]; depth: number }
  | { kind: "quote"; runs: Run[]; depth: number }
  | { kind: "bullet"; runs: Run[]; depth: number }
  | { kind: "number"; index: number; runs: Run[]; depth: number }
  | { kind: "check"; checked: boolean; runs: Run[]; depth: number }
  | { kind: "code"; text: string; depth: number }
  | { kind: "table"; rows: Run[][][]; depth: number }
  | { kind: "image"; url: string; caption: string; depth: number }
  | { kind: "divider"; depth: number };

/** The shapes we read from BlockNote (kept loose: custom and future block types still pass through). */
interface AnyInline {
  type: string;
  text?: string;
  href?: string;
  styles?: Record<string, unknown>;
  content?: AnyInline[] | string;
  props?: Record<string, unknown>;
}
export interface AnyBlock {
  type: string;
  props?: Record<string, unknown>;
  content?:
    | AnyInline[]
    | {
        type: "tableContent";
        rows: { cells: (AnyInline[] | { content?: AnyInline[] })[] }[];
      }
    | string;
  children?: AnyBlock[];
}

export function runsOf(content: AnyBlock["content"] | AnyInline[] | undefined, href?: string): Run[] {
  if (!content) return [];
  if (typeof content === "string") return [{ text: content, href }];
  if (!Array.isArray(content)) return [];
  return content.flatMap((c): Run[] => {
    if (c.type === "text") {
      const s = c.styles ?? {};
      return [
        {
          text: c.text ?? "",
          bold: !!s.bold,
          italic: !!s.italic,
          underline: !!s.underline,
          strike: !!s.strike,
          code: !!s.code,
          href,
        },
      ];
    }
    if (c.type === "link") return runsOf(c.content as AnyInline[], c.href);
    if (c.type === "mention") return [{ text: `@${String(c.props?.name ?? "")}`, bold: true }];
    return c.text ? [{ text: c.text }] : [];
  });
}

export const plainText = (runs: Run[]) => runs.map((r) => r.text).join("");

export function toOutline(blocks: AnyBlock[], depth = 0): ExportNode[] {
  const out: ExportNode[] = [];
  let number = 0;
  for (const b of blocks) {
    const p = b.props ?? {};
    // Numbered items count up within a run of siblings (a list can start at a chosen number).
    number = b.type === "numberedListItem" ? (number === 0 && Number(p.start) > 0 ? Number(p.start) : number + 1) : 0;
    switch (b.type) {
      case "heading":
        out.push({
          kind: "heading",
          level: Math.min(3, Math.max(1, Number(p.level) || 1)) as 1 | 2 | 3,
          runs: runsOf(b.content),
          depth,
        });
        break;
      case "quote":
        out.push({ kind: "quote", runs: runsOf(b.content), depth });
        break;
      case "bulletListItem":
      case "toggleListItem":
        out.push({ kind: "bullet", runs: runsOf(b.content), depth });
        break;
      case "numberedListItem":
        out.push({
          kind: "number",
          index: number,
          runs: runsOf(b.content),
          depth,
        });
        break;
      case "checkListItem":
        out.push({
          kind: "check",
          checked: !!p.checked,
          runs: runsOf(b.content),
          depth,
        });
        break;
      case "codeBlock":
        out.push({ kind: "code", text: plainText(runsOf(b.content)), depth });
        break;
      case "table": {
        const table = b.content as { rows?: { cells: (AnyInline[] | { content?: AnyInline[] })[] }[] } | undefined;
        const rows = (table?.rows ?? []).map((r) => r.cells.map((cell) => runsOf(Array.isArray(cell) ? cell : (cell.content ?? []))));
        out.push({ kind: "table", rows, depth });
        break;
      }
      case "image":
        if (p.url)
          out.push({
            kind: "image",
            url: String(p.url),
            caption: String(p.caption ?? ""),
            depth,
          });
        break;
      case "divider":
        out.push({ kind: "divider", depth });
        break;
      default: {
        // paragraph, and anything else with text (files and media become their name/link)
        const runs = runsOf(b.content);
        if (!runs.length && p.url) runs.push({ text: String(p.name || p.url), href: String(p.url) });
        out.push({ kind: "paragraph", runs, depth });
      }
    }
    if (b.children?.length) out.push(...toOutline(b.children, depth + 1));
  }
  return out;
}

/** Any image (incl. WebP) as PNG bytes plus its size, via a canvas: both Word and PDF take PNG. */
export async function loadImage(url: string): Promise<{ data: Uint8Array; width: number; height: number } | null> {
  try {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) return null;
    const bitmap = await createImageBitmap(await res.blob());
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return null;
    return {
      data: new Uint8Array(await blob.arrayBuffer()),
      width: bitmap.width,
      height: bitmap.height,
    };
  } catch {
    return null; // cross-origin or broken image: skip it rather than fail the whole export
  }
}

/** Scale to fit a width, keeping the aspect ratio. */
export const fit = (w: number, h: number, maxW: number) => (w > maxW ? { width: maxW, height: Math.round((h * maxW) / w) } : { width: w, height: h });
