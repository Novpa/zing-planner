import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import { TEXT_SIZE_SCRIPT } from "@/lib/text-size";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Zing Planner",
  description: "Your team's workspace: tasks, calendar, notes, tables, chat and calls in one place.",
  applicationName: "Zing Planner",
  // Added to an iPhone's Home Screen: opens full screen, named "Zing Planner", with a status bar in the app's colours.
  appleWebApp: { capable: true, title: "Zing Planner", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

// The browser bar and phone status bar take the app's surface colour, light or dark. Pinch-zoom stays allowed.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#18181b" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The head script sets this device's text size on <html> before React loads.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: TEXT_SIZE_SCRIPT }} />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable} font-sans antialiased`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
