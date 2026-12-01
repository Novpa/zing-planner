import type { MetadataRoute } from "next";

/** Makes Zing Planner installable (Add to Home Screen / Install app), which iPhones also require before they allow notifications. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Zing Planner",
    short_name: "Zing Planner",
    description: "Your team's workspace: tasks, calendar, notes, tables, chat and calls in one place.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#09090b",
    theme_color: "#09090b",
    categories: ["productivity", "business"],
    icons: [
      { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Long-press the app icon (Android, and desktop installs).
    shortcuts: [
      { name: "New task", url: "/?new=task", icons: [{ src: "/pwa-icon/192", sizes: "192x192" }] },
      { name: "Today", url: "/", icons: [{ src: "/pwa-icon/192", sizes: "192x192" }] },
      { name: "Calendar", url: "/calendar", icons: [{ src: "/pwa-icon/192", sizes: "192x192" }] },
      { name: "Chat", url: "/chat", icons: [{ src: "/pwa-icon/192", sizes: "192x192" }] },
    ],
  };
}
