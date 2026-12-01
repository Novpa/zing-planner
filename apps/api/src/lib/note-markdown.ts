import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { NOTE_FRAGMENT } from "@orbit/shared";
import { docText } from "./notes-collab";

/**
 * Markdown (as the assistant writes it) → a note's live document, in the structure BlockNote stores
 * (blockGroup > blockContainer > content [+ nested blockGroup]), so the server needs no editor.
 * Covers what a written document uses: headings, paragraphs, bullet/numbered/check lists (nested by
 * indent), quotes, dividers, tables, and **bold**, *italic*, `code`, ~~strike~~ and [links](…).
 */

type Attrs = Record<string, unknown>;
type Run = { text: string; marks: Attrs };
interface Block {
  type: string;
  attrs?: Attrs;
  runs?: Run[];
  rows?: Run[][][];
  children: Block[];
}

const TEXT_BLOCK = { backgroundColor: "default", textColor: "default", textAlignment: "left" };
const SAFE_LINK = /^(https?:\/\/|mailto:|\/(?!\/))/i;

/** `**a** and [b](/x)` → text runs with marks. */
export function inlineRuns(text: string): Run[] {
  const runs: Run[] = [];
  const re = /\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\*)|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), marks: {} });
    const [, bold, bold2, strike, code, linkText, href, italic, italic2] = m;
    if (bold ?? bold2) runs.push(...inlineRuns(bold ?? bold2).map((r) => ({ ...r, marks: { ...r.marks, bold: {} } })));
    else if (strike) runs.push(...inlineRuns(strike).map((r) => ({ ...r, marks: { ...r.marks, strike: {} } })));
    else if (code) runs.push({ text: code, marks: { code: {} } });
    else if (linkText) runs.push(...inlineRuns(linkText).map((r) => ({ ...r, marks: SAFE_LINK.test(href) ? { ...r.marks, link: { href } } : r.marks })));
    else runs.push(...inlineRuns(italic ?? italic2).map((r) => ({ ...r, marks: { ...r.marks, italic: {} } })));
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), marks: {} });
  return runs.filter((r) => r.text);
}

const tableCells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => inlineRuns(c.trim().replace(/\\\|/g, "|")));
const isTableRule = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

/** Lines → blocks; list items nest under the item above when indented further. */
function parse(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const root: Block[] = [];
  // Open list items by indent, so a deeper item becomes a child of the one above.
  let stack: { indent: number; block: Block }[] = [];
  let paragraph: string[] = [];
  const add = (block: Block, indent = -1) => {
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    (indent >= 0 && stack.length ? stack[stack.length - 1].block.children : root).push(block);
    if (indent >= 0) stack.push({ indent, block });
    else stack = [];
  };
  const flush = () => {
    if (paragraph.length) add({ type: "paragraph", attrs: TEXT_BLOCK, runs: inlineRuns(paragraph.join(" ")), children: [] });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const indent = line.match(/^\s*/)![0].replace(/\t/g, "  ").length;
    const body = line.trim();
    let m: RegExpMatchArray | null;
    if (!body) {
      flush();
      continue;
    }
    if ((m = body.match(/^(#{1,6})\s+(.*)$/))) {
      flush();
      add({ type: "heading", attrs: { ...TEXT_BLOCK, level: Math.min(3, m[1].length), isToggleable: false }, runs: inlineRuns(m[2].replace(/\s#+$/, "")), children: [] });
    } else if (/^([-*_])(\s*\1){2,}$/.test(body)) {
      flush();
      add({ type: "divider", children: [] });
    } else if ((m = body.match(/^[-*+]\s+\[([ xX])\]\s+(.*)$/))) {
      flush();
      add({ type: "checkListItem", attrs: { ...TEXT_BLOCK, checked: m[1] !== " " }, runs: inlineRuns(m[2]), children: [] }, indent);
    } else if ((m = body.match(/^[-*+•]\s+(.*)$/))) {
      flush();
      add({ type: "bulletListItem", attrs: TEXT_BLOCK, runs: inlineRuns(m[1]), children: [] }, indent);
    } else if ((m = body.match(/^(\d+)[.)]\s+(.*)$/))) {
      flush();
      add({ type: "numberedListItem", attrs: TEXT_BLOCK, runs: inlineRuns(m[2]), children: [] }, indent);
    } else if ((m = body.match(/^>\s?(.*)$/))) {
      flush();
      add({ type: "quote", attrs: { backgroundColor: "default", textColor: "default" }, runs: inlineRuns(m[1]), children: [] });
    } else if (body.startsWith("|") && isTableRule(lines[i + 1] ?? "")) {
      flush();
      const rows = [tableCells(body)];
      for (i += 2; i < lines.length && lines[i].trim().startsWith("|"); i++) rows.push(tableCells(lines[i]));
      i--;
      const width = Math.max(...rows.map((r) => r.length));
      add({ type: "table", attrs: { textColor: "default" }, rows: rows.map((r) => Array.from({ length: width }, (_, c) => r[c] ?? [])), children: [] });
    } else if (stack.length && indent > stack[stack.length - 1].indent && !paragraph.length) {
      // A wrapped line of the list item above.
      const runs = stack[stack.length - 1].block.runs!;
      runs.push({ text: " ", marks: {} }, ...inlineRuns(body));
    } else {
      if (!paragraph.length) stack = [];
      paragraph.push(body);
    }
  }
  flush();
  return root;
}

function textNode(runs: Run[]) {
  const text = new Y.XmlText();
  let at = 0;
  for (const r of runs) {
    text.insert(at, r.text, r.marks);
    at += r.text.length;
  }
  return text;
}

function element(name: string, attrs: Attrs = {}, children: (Y.XmlElement | Y.XmlText)[] = []) {
  const el = new Y.XmlElement(name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v as string);
  if (children.length) el.insert(0, children);
  return el;
}

function container(block: Block): Y.XmlElement {
  const content =
    block.type === "table"
      ? element(
          "table",
          block.attrs,
          block.rows!.map((row) =>
            element(
              "tableRow",
              {},
              row.map((cell) => element("tableCell", { ...TEXT_BLOCK, colspan: 1, rowspan: 1 }, [element("tableParagraph", {}, cell.length ? [textNode(cell)] : [])])),
            ),
          ),
        )
      : element(block.type, block.attrs, block.runs?.length ? [textNode(block.runs)] : []);
  const parts = [content];
  if (block.children.length) parts.push(element("blockGroup", {}, block.children.map(container)));
  return element("blockContainer", { id: randomUUID() }, parts);
}

/** The stored document (Yjs update) and its plain text, for a new note. */
export function markdownToNote(markdown: string): { ydoc: Uint8Array<ArrayBuffer>; text: string } {
  const doc = new Y.Doc();
  const blocks = parse(markdown);
  doc.getXmlFragment(NOTE_FRAGMENT).insert(0, [element("blockGroup", {}, (blocks.length ? blocks : [{ type: "paragraph", attrs: TEXT_BLOCK, children: [] }]).map(container))]);
  const result = { ydoc: Uint8Array.from(Y.encodeStateAsUpdate(doc)), text: docText(doc) };
  doc.destroy();
  return result;
}
