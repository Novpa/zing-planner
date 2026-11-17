import type { CompanyDTO } from "@orbit/shared";
import { cn } from "@/lib/cn";

/** A company's logo, or its initial on its colour. */
export function CompanyBadge({ company, size = 36, className }: { company: Pick<CompanyDTO, "name" | "color" | "logoUrl">; size?: number; className?: string }) {
  if (company.logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- served by the API behind sign-in
    return <img src={company.logoUrl} alt="" width={size} height={size} className={cn("shrink-0 rounded-lg border border-border bg-surface object-contain", className)} />;
  }
  return (
    <span
      aria-hidden
      className={cn("flex shrink-0 items-center justify-center rounded-lg font-semibold text-white", className)}
      style={{ width: size, height: size, background: company.color, fontSize: size * 0.42 }}
    >
      {company.name.trim()[0]?.toUpperCase() ?? "?"}
    </span>
  );
}
