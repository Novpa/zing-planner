import { Zap } from "lucide-react";

/** Zing Planner's mark. The same bolt is drawn in app/icon.svg, apple-icon.tsx and pwa-icon (keep them in step). */
export function AppLogo({ className }: { className?: string }) {
  return <Zap className={className} aria-hidden />;
}
