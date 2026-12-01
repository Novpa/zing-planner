import { Document, Font, Image, Link, Page, pdf, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { Style } from "@react-pdf/types";
import { fit, loadImage, type ExportNode, type Run } from "./blocks";

// Emoji in titles and text are drawn as images (the built-in PDF fonts have none).
Font.registerEmojiSource({
  format: "png",
  url: "https://cdnjs.cloudflare.com/ajax/libs/twemoji/14.0.2/72x72/",
});

const ACCENT = "#4f46e5";
const MUTED = "#71717a";
const CONTENT_WIDTH = 595 - 2 * 56; // A4 points minus margins
const INDENT = 16;

const s = StyleSheet.create({
  page: {
    paddingVertical: 56,
    paddingHorizontal: 56,
    paddingBottom: 64,
    fontFamily: "Helvetica",
    fontSize: 11,
    lineHeight: 1.5,
    color: "#18181b",
  },
  title: {
    fontSize: 26,
    fontFamily: "Helvetica-Bold",
    marginBottom: 16,
    lineHeight: 1.2,
  },
  h1: {
    fontSize: 20,
    fontFamily: "Helvetica-Bold",
    marginTop: 14,
    marginBottom: 6,
    lineHeight: 1.25,
  },
  h2: {
    fontSize: 16,
    fontFamily: "Helvetica-Bold",
    marginTop: 12,
    marginBottom: 4,
    lineHeight: 1.25,
  },
  h3: {
    fontSize: 13,
    fontFamily: "Helvetica-Bold",
    marginTop: 10,
    marginBottom: 4,
  },
  p: { marginBottom: 6 },
  quote: {
    borderLeftWidth: 3,
    borderLeftColor: "#d4d4d8",
    paddingLeft: 10,
    color: "#3f3f46",
    marginBottom: 6,
    fontFamily: "Helvetica-Oblique",
  },
  row: { flexDirection: "row", marginBottom: 3 },
  marker: { width: 16 },
  box: {
    width: 9,
    height: 9,
    borderWidth: 1,
    borderColor: "#71717a",
    borderRadius: 2,
    marginTop: 3,
    marginRight: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  boxFill: { width: 5, height: 5, backgroundColor: ACCENT, borderRadius: 1 },
  code: {
    fontFamily: "Courier",
    fontSize: 9.5,
    backgroundColor: "#f4f4f5",
    padding: 8,
    borderRadius: 4,
    marginBottom: 8,
    lineHeight: 1.4,
  },
  table: { borderWidth: 1, borderColor: "#e4e4e7", marginBottom: 10 },
  tr: { flexDirection: "row" },
  td: {
    flex: 1,
    padding: 5,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: "#e4e4e7",
  },
  caption: { fontSize: 9, color: MUTED, textAlign: "center", marginTop: 3 },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: "#e4e4e7",
    marginVertical: 10,
  },
  footer: {
    position: "absolute",
    bottom: 28,
    left: 56,
    right: 56,
    fontSize: 8.5,
    color: MUTED,
    flexDirection: "row",
    justifyContent: "space-between",
  },
});

/** Helvetica comes in four cuts; pick the one matching the run (code is Courier). */
function font(r: Run) {
  if (r.code) return "Courier";
  if (r.bold && r.italic) return "Helvetica-BoldOblique";
  if (r.bold) return "Helvetica-Bold";
  if (r.italic) return "Helvetica-Oblique";
  return undefined;
}

function Runs({ runs }: { runs: Run[] }) {
  return (
    <>
      {runs.map((r, i) => {
        const decoration = r.underline && r.strike ? "underline line-through" : r.underline ? "underline" : r.strike ? "line-through" : undefined;
        const style: Style = {
          fontFamily: font(r),
          textDecoration: decoration,
          backgroundColor: r.code ? "#f1f1f4" : undefined,
          color: r.href ? ACCENT : undefined,
        };
        return r.href ? (
          <Link key={i} src={r.href} style={style}>
            {r.text}
          </Link>
        ) : (
          <Text key={i} style={style}>
            {r.text}
          </Text>
        );
      })}
    </>
  );
}

type Img = { dataUrl: string; width: number; height: number } | null;

async function loadForPdf(url: string): Promise<Img> {
  const img = await loadImage(url);
  if (!img) return null;
  let binary = "";
  for (let i = 0; i < img.data.length; i += 0x8000) binary += String.fromCharCode(...img.data.subarray(i, i + 0x8000));
  return {
    dataUrl: `data:image/png;base64,${btoa(binary)}`,
    width: img.width,
    height: img.height,
  };
}

function Node({ node, images }: { node: ExportNode; images: Map<string, Img> }) {
  const indent = { marginLeft: node.depth * INDENT };
  switch (node.kind) {
    case "heading":
      return (
        <Text style={[[s.h1, s.h2, s.h3][node.level - 1], indent]} minPresenceAhead={40}>
          <Runs runs={node.runs} />
        </Text>
      );
    case "quote":
      return (
        <View style={[s.quote, indent]}>
          <Text>
            <Runs runs={node.runs} />
          </Text>
        </View>
      );
    case "bullet":
    case "number":
      return (
        <View style={[s.row, indent]} wrap={false}>
          <Text style={s.marker}>{node.kind === "bullet" ? "•" : `${node.index}.`}</Text>
          <Text style={{ flex: 1 }}>
            <Runs runs={node.runs} />
          </Text>
        </View>
      );
    case "check":
      return (
        <View style={[s.row, indent]} wrap={false}>
          <View style={s.box}>{node.checked && <View style={s.boxFill} />}</View>
          <Text
            style={{
              flex: 1,
              color: node.checked ? MUTED : undefined,
              textDecoration: node.checked ? "line-through" : undefined,
            }}
          >
            <Runs runs={node.runs} />
          </Text>
        </View>
      );
    case "code":
      return <Text style={[s.code, indent]}>{node.text}</Text>;
    case "table": {
      const cols = Math.max(1, ...node.rows.map((r) => r.length));
      return (
        <View style={[s.table, indent]}>
          {node.rows.map((row, i) => (
            <View key={i} style={s.tr} wrap={false}>
              {Array.from({ length: cols }, (_, c) => (
                <Text
                  key={c}
                  style={[
                    s.td,
                    i === 0
                      ? {
                          fontFamily: "Helvetica-Bold",
                          backgroundColor: "#fafafa",
                        }
                      : {},
                  ]}
                >
                  <Runs runs={row[c] ?? []} />
                </Text>
              ))}
            </View>
          ))}
        </View>
      );
    }
    case "image": {
      const img = images.get(node.url);
      if (!img) return null;
      const size = fit(img.width * 0.75, img.height * 0.75, CONTENT_WIDTH - node.depth * INDENT); // px → pt
      return (
        <View style={[{ marginVertical: 6, alignItems: "center" }, indent]} wrap={false}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- a PDF image, not an <img>; react-pdf has no alt */}
          <Image src={img.dataUrl} style={size} />
          {node.caption && <Text style={s.caption}>{node.caption}</Text>}
        </View>
      );
    }
    case "divider":
      return <View style={s.divider} />;
    default:
      return (
        <Text style={[s.p, indent]}>
          <Runs runs={node.runs} />
          {!node.runs.length && " "}
        </Text>
      );
  }
}

export async function toPdf(title: string, outline: ExportNode[]): Promise<Blob> {
  const urls = [...new Set(outline.flatMap((n) => (n.kind === "image" ? [n.url] : [])))];
  const images = new Map(await Promise.all(urls.map(async (u) => [u, await loadForPdf(u)] as const)));
  const exported = new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const doc = (
    <Document title={title} creator="Zing Planner" producer="Zing Planner">
      <Page size="A4" style={s.page}>
        <Text style={s.title}>{title}</Text>
        {outline.map((node, i) => (
          <Node key={i} node={node} images={images} />
        ))}
        <View style={s.footer} fixed>
          <Text>{exported}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
  return pdf(doc).toBlob();
}
