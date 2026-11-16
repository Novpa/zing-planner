import * as Y from "yjs";
import { NOTE_FRAGMENT } from "@orbit/shared";

/**
 * A note's live document (BlockNote's Yjs XML) → plain HTML that Google Drive turns into a Google Doc.
 * Reads the stored structure directly (blockGroup > blockContainer > content [+ nested blockGroup]),
 * so the server needs no editor. Unknown block types keep their text.
 */

type Delta = { insert: string | object; attributes?: Record<string, unknown> };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(node: Y.XmlElement | Y.XmlText | Y.XmlFragment): string {
  return (node as Y.XmlElement)
    .toArray()
    .map((child) => {
      if (child instanceof Y.XmlText) {
        return (child.toDelta() as Delta[])
          .map(({ insert, attributes: a = {} }) => {
            if (typeof insert !== "string") return "";
            let html = esc(insert).replace(/\n/g, "<br>");
            if (a.code) html = `<code>${html}</code>`;
            if (a.bold) html = `<b>${html}</b>`;
            if (a.italic) html = `<i>${html}</i>`;
            if (a.underline) html = `<u>${html}</u>`;
            if (a.strike) html = `<s>${html}</s>`;
            const href = (a.link as { href?: string } | undefined)?.href;
            if (href && /^(https?:|mailto:)/i.test(href)) html = `<a href="${esc(href)}">${html}</a>`;
            return html;
          })
          .join("");
      }
      if (child instanceof Y.XmlElement && child.nodeName === "mention") return `<b>@${esc(String(child.getAttribute("name") ?? ""))}</b>`;
      return child instanceof Y.XmlElement ? inline(child) : "";
    })
    .join("");
}

const attr = (el: Y.XmlElement, name: string) => {
  const v = el.getAttribute(name) as unknown;
  return v === undefined || v === null || v === "undefined" ? undefined : String(v);
};

export interface HtmlOptions {
  /** Turns an image URL from the note into something Google can embed (a data: URI), or null to link it instead. */
  image?: (url: string) => string | null;
  /** Makes relative links absolute (e.g. images that couldn't be embedded). */
  origin: string;
}

function table(el: Y.XmlElement) {
  const rows = el
    .toArray()
    .filter((r): r is Y.XmlElement => r instanceof Y.XmlElement)
    .map(
      (row, i) =>
        `<tr>${row
          .toArray()
          .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement)
          .map((cell) => {
            const tag = i === 0 || cell.nodeName === "tableHeader" ? "th" : "td";
            return `<${tag} style="border:1px solid #d4d4d8;padding:4px 8px;text-align:left">${inline(cell)}</${tag}>`;
          })
          .join("")}</tr>`,
    )
    .join("");
  return `<table style="border-collapse:collapse">${rows}</table>`;
}

/** One block's own content (its children are rendered by the caller). */
function block(content: Y.XmlElement, opts: HtmlOptions): string {
  switch (content.nodeName) {
    case "heading": {
      const level = Math.min(3, Math.max(1, Number(attr(content, "level")) || 1));
      return `<h${level}>${inline(content)}</h${level}>`;
    }
    case "quote":
      return `<blockquote style="border-left:3px solid #d4d4d8;margin:0;padding-left:12px;color:#52525b"><i>${inline(content)}</i></blockquote>`;
    case "codeBlock":
      return `<pre style="background:#f4f4f5;padding:8px;font-family:Consolas,monospace">${inline(content)}</pre>`;
    case "table":
      return table(content);
    case "image": {
      const url = attr(content, "url");
      if (!url) return "";
      const caption = attr(content, "caption");
      const src = opts.image?.(url);
      const body = src
        ? `<img src="${src}" alt="${esc(caption ?? "")}" style="max-width:100%">`
        : `<a href="${esc(new URL(url, opts.origin).href)}">${esc(caption || "Image")}</a>`;
      return `<p style="text-align:center">${body}${src && caption ? `<br><i style="color:#71717a">${esc(caption)}</i>` : ""}</p>`;
    }
    case "divider":
      return "<hr>";
    case "checkListItem":
      return `<p>${attr(content, "checked") === "true" ? "☑" : "☐"} ${inline(content)}</p>`;
    default: {
      const url = attr(content, "url"); // video/audio/file blocks: a link
      const text = inline(content);
      return `<p>${text || (url ? `<a href="${esc(new URL(url, opts.origin).href)}">${esc(attr(content, "name") || url)}</a>` : "<br>")}</p>`;
    }
  }
}

const LIST = { bulletListItem: "ul", toggleListItem: "ul", numberedListItem: "ol" } as Record<string, string>;

/** A blockGroup: consecutive list items share one <ul>/<ol>; children nest inside their item. */
function group(el: Y.XmlElement | Y.XmlFragment, opts: HtmlOptions): string {
  const out: string[] = [];
  let open: string | null = null;
  for (const container of el.toArray()) {
    if (!(container instanceof Y.XmlElement)) continue;
    if (container.nodeName === "blockGroup") {
      out.push(group(container, opts));
      continue;
    }
    const parts = container.toArray().filter((c): c is Y.XmlElement => c instanceof Y.XmlElement);
    const content = parts.find((p) => p.nodeName !== "blockGroup");
    const children = parts.find((p) => p.nodeName === "blockGroup");
    if (!content) continue;
    const list = LIST[content.nodeName];
    if (list !== open) {
      if (open) out.push(`</${open}>`);
      if (list) out.push(list === "ol" && attr(content, "start") ? `<ol start="${Number(attr(content, "start"))}">` : `<${list}>`);
      open = list ?? null;
    }
    const nested = children ? group(children, opts) : "";
    if (list) out.push(`<li>${inline(content)}${nested}</li>`);
    else out.push(block(content, opts) + (nested ? `<div style="margin-left:24px">${nested}</div>` : ""));
  }
  if (open) out.push(`</${open}>`);
  return out.join("");
}

export function noteHtml(note: { title: string; emoji: string | null; ydoc: Uint8Array | null }, opts: HtmlOptions & { header?: string }) {
  const doc = new Y.Doc();
  if (note.ydoc) Y.applyUpdate(doc, note.ydoc);
  const body = group(doc.getXmlFragment(NOTE_FRAGMENT), opts);
  doc.destroy();
  const title = `${note.emoji ? `${note.emoji} ` : ""}${note.title.trim() || "Untitled"}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${opts.header ?? ""}<h1>${esc(title)}</h1>${body}</body></html>`;
}
