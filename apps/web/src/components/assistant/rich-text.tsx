import { Fragment } from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";

/**
 * Tiny, safe renderer for the markdown the assistant writes: paragraphs, headings, bullets, numbered
 * lists, simple tables, **bold**, *italic*, `code` and [links](…). Links to pages in the app (its sources)
 * open in the app; web links open in a new tab; anything else stays plain text.
 */
function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|(?<![\w*])\*[^*\s][^*]*\*(?!\*))/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-foreground/10 px-1 text-[0.9em]">{part.slice(1, -1)}</code>;
    const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link) {
      const [, label, href] = link;
      const cls = "text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent";
      if (/^\/(?!\/)/.test(href))
        return (
          <Link key={i} href={href} className={cls}>
            {label}
          </Link>
        );
      if (/^https?:\/\//i.test(href))
        return (
          <a key={i} href={href} target="_blank" rel="noopener noreferrer" className={cls}>
            {label}
          </a>
        );
      return <Fragment key={i}>{label}</Fragment>;
    }
    if (part.length > 2 && part.startsWith("*") && part.endsWith("*")) return <em key={i}>{part.slice(1, -1)}</em>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

type Block = { type: "p" | "ul" | "ol" | "h" | "table" | "hr"; lines: string[] };

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

export function RichText({ text }: { text: string }) {
  const blocks: Block[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const row = /^\s*\|.*\|\s*$/.test(line);
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ type: "hr", lines: [""] });
      continue;
    }
    const type = heading ? "h" : row ? "table" : bullet ? "ul" : numbered ? "ol" : "p";
    const content = heading?.[1] ?? bullet?.[1] ?? numbered?.[1] ?? line;
    if (!content.trim()) {
      blocks.push({ type: "p", lines: [] });
      continue;
    }
    if (type === "table" && /^[\s|:-]+$/.test(line)) continue; // the |---|---| line under the header
    const last = blocks[blocks.length - 1];
    if (last && last.type === type && type !== "h" && (type !== "p" || last.lines.length)) last.lines.push(content);
    else blocks.push({ type, lines: [content] });
  }
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {blocks.map((b, i) =>
        !b.lines.length ? null : b.type === "hr" ? (
          <hr key={i} className="border-border" />
        ) : b.type === "h" ? (
          <p key={i} className="pt-1 font-semibold">
            {inline(b.lines[0])}
          </p>
        ) : b.type === "table" ? (
          <div key={i} className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <tbody>
                {b.lines.map((l, j) => (
                  <tr key={j} className={cn(j === 0 && "font-medium")}>
                    {cells(l).map((c, k) => (
                      <td key={k} className="border border-border px-2 py-1 align-top">
                        {inline(c)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : b.type === "p" ? (
          <p key={i}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l)}</Fragment>)}</p>
        ) : b.type === "ul" ? (
          <ul key={i} className="list-disc space-y-1 pl-5">{b.lines.map((l, j) => <li key={j}>{inline(l)}</li>)}</ul>
        ) : (
          <ol key={i} className="list-decimal space-y-1 pl-5">{b.lines.map((l, j) => <li key={j}>{inline(l)}</li>)}</ol>
        ),
      )}
    </div>
  );
}
