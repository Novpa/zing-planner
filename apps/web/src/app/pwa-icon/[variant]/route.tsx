import { ImageResponse } from "next/og";

/** App icons from the Orbit logo: /pwa-icon/192, /pwa-icon/512, /pwa-icon/maskable (safe-zone padding),
 *  and /pwa-icon/badge (white on transparent, for Android's status bar). */
const VARIANTS = {
  "192": { size: 192, logo: 132, tile: true, color: "#818cf8" },
  "512": { size: 512, logo: 352, tile: true, color: "#818cf8" },
  maskable: { size: 512, logo: 280, tile: true, color: "#818cf8" },
  badge: { size: 96, logo: 88, tile: false, color: "#ffffff" },
} as const;

export async function GET(_req: Request, { params }: { params: Promise<{ variant: string }> }) {
  const v = VARIANTS[(await params).variant as keyof typeof VARIANTS];
  if (!v) return new Response("Not found", { status: 404 });
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: v.tile ? "#18181b" : "transparent" }}>
        <svg width={v.logo} height={v.logo} viewBox="0 0 24 24" fill="none" stroke={v.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3" />
          <circle cx="19" cy="5" r="2" />
          <circle cx="5" cy="19" r="2" />
          <path d="M10.4 21.9a10 10 0 0 0 9.941-15.416" />
          <path d="M13.5 2.1a10 10 0 0 0-9.841 15.416" />
        </svg>
      </div>
    ),
    { width: v.size, height: v.size, headers: { "Cache-Control": "public, max-age=86400" } },
  );
}
