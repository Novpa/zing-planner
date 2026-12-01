import Link from "next/link";
import { AppLogo } from "@/components/brand";

/** Public pages (no login needed): linked from Google's consent screen. */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <Link href="/about" className="mb-8 inline-flex items-center gap-2 font-semibold">
          <AppLogo className="size-5 text-accent" /> Zing Planner
        </Link>
        <article className="space-y-4 text-sm leading-relaxed [&_h1]:text-2xl [&_h1]:font-semibold [&_h2]:pt-4 [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:text-muted [&_li]:text-muted">
          {children}
        </article>
        <footer className="mt-12 flex gap-4 border-t border-border pt-4 text-xs text-muted">
          <Link href="/about" className="hover:text-foreground">
            About
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-foreground">
            Terms
          </Link>
          <Link href="/login" className="hover:text-foreground">
            Sign in
          </Link>
        </footer>
      </div>
    </div>
  );
}
