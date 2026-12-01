import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from "docx";
import { fit, loadImage, type ExportNode, type Run } from "./blocks";

const INDENT = 360; // twips per nesting level
const PAGE_WIDTH_PX = 600; // usable width at 96 dpi with default margins
const MONO = "Consolas";

function textRuns(runs: Run[]): ParagraphChild[] {
  return runs.map((r) => {
    const run = new TextRun({
      text: r.text,
      bold: r.bold,
      italics: r.italic,
      underline: r.underline || r.href ? {} : undefined,
      strike: r.strike,
      font: r.code ? MONO : undefined,
      color: r.href ? "4F46E5" : undefined,
      shading: r.code ? { type: ShadingType.CLEAR, fill: "F1F1F4", color: "auto" } : undefined,
    });
    return r.href ? new ExternalHyperlink({ link: r.href, children: [run] }) : run;
  });
}

async function toParagraphs(node: ExportNode): Promise<(Paragraph | Table)[]> {
  const indent = node.depth ? { left: node.depth * INDENT } : undefined;
  switch (node.kind) {
    case "heading":
      return [
        new Paragraph({
          heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][node.level - 1],
          children: textRuns(node.runs),
          indent,
        }),
      ];
    case "quote":
      return [
        new Paragraph({
          children: textRuns(node.runs.map((r) => ({ ...r, italic: true }))),
          indent: { left: node.depth * INDENT + 240 },
          border: {
            left: {
              style: BorderStyle.SINGLE,
              size: 18,
              color: "A1A1AA",
              space: 8,
            },
          },
        }),
      ];
    case "bullet":
      return [
        new Paragraph({
          children: textRuns(node.runs),
          numbering: { reference: "bullets", level: Math.min(node.depth, 8) },
        }),
      ];
    case "number":
      return [
        new Paragraph({
          children: [new TextRun(`${node.index}. `), ...textRuns(node.runs)],
          indent: { left: node.depth * INDENT + INDENT, hanging: INDENT },
        }),
      ];
    case "check":
      return [
        new Paragraph({
          children: [
            new TextRun(node.checked ? "☑ " : "☐ "),
            ...textRuns(
              node.runs.map((r) => ({
                ...r,
                strike: r.strike || node.checked,
              })),
            ),
          ],
          indent: { left: node.depth * INDENT + INDENT, hanging: INDENT },
        }),
      ];
    case "code":
      return node.text.split("\n").map(
        (line) =>
          new Paragraph({
            children: [new TextRun({ text: line || " ", font: MONO, size: 19 })],
            shading: { type: ShadingType.CLEAR, fill: "F4F4F5", color: "auto" },
            indent,
            spacing: { after: 0 },
          }),
      );
    case "table": {
      const cols = Math.max(1, ...node.rows.map((r) => r.length));
      return [
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: node.rows.map(
            (row, i) =>
              new TableRow({
                tableHeader: i === 0,
                children: Array.from(
                  { length: cols },
                  (_, c) =>
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: textRuns(
                            (row[c] ?? []).map((r) => ({
                              ...r,
                              bold: r.bold || i === 0,
                            })),
                          ),
                        }),
                      ],
                    }),
                ),
              }),
          ),
        }),
        new Paragraph({ children: [] }),
      ];
    }
    case "image": {
      const img = await loadImage(node.url);
      if (!img)
        return [
          new Paragraph({
            children: [
              new ExternalHyperlink({
                link: new URL(node.url, location.origin).href,
                children: [
                  new TextRun({
                    text: node.caption || "Image",
                    underline: {},
                    color: "4F46E5",
                  }),
                ],
              }),
            ],
          }),
        ];
      return [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new ImageRun({
              type: "png",
              data: img.data,
              transformation: fit(img.width, img.height, PAGE_WIDTH_PX),
            }),
          ],
        }),
        ...(node.caption
          ? [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: node.caption,
                    italics: true,
                    color: "71717A",
                    size: 18,
                  }),
                ],
              }),
            ]
          : []),
      ];
    }
    case "divider":
      return [
        new Paragraph({
          children: [],
          border: {
            bottom: {
              style: BorderStyle.SINGLE,
              size: 6,
              color: "D4D4D8",
              space: 4,
            },
          },
        }),
      ];
    default:
      return [new Paragraph({ children: textRuns(node.runs), indent })];
  }
}

export async function toDocx(title: string, outline: ExportNode[]): Promise<Blob> {
  const body = (await Promise.all(outline.map(toParagraphs))).flat();
  const doc = new Document({
    title,
    creator: "Zing Planner",
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    numbering: {
      config: [
        {
          reference: "bullets",
          levels: Array.from({ length: 9 }, (_, level) => ({
            level,
            format: LevelFormat.BULLET,
            text: ["•", "◦", "▪"][level % 3],
            alignment: AlignmentType.LEFT,
            style: {
              paragraph: {
                indent: { left: (level + 1) * INDENT, hanging: INDENT },
              },
            },
          })),
        },
      ],
    },
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.TITLE,
            children: [new TextRun(title)],
          }),
          ...body,
        ],
      },
    ],
  });
  return Packer.toBlob(doc);
}
