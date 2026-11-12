"use client";

import { Check } from "lucide-react";
import type { Priority, TaskStatus } from "@orbit/shared";
import { cn } from "@/lib/cn";
import { burst } from "@/lib/celebrate";

const RING: Record<Priority, string> = {
  URGENT: "border-red-500",
  HIGH: "border-orange-500",
  MEDIUM: "border-muted/60",
  LOW: "border-muted/60",
};

export function StatusCheckbox({
  status,
  priority,
  onToggle,
  size = "md",
}: {
  status: TaskStatus;
  priority: Priority;
  onToggle: () => void;
  size?: "sm" | "md";
}) {
  const done = status === "DONE";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? "Mark as not done" : "Mark as done"}
      onClick={(e) => {
        e.stopPropagation();
        if (!done) burst(e.clientX, e.clientY);
        onToggle();
      }}
      className={cn(
        "group/check flex shrink-0 items-center justify-center rounded-full border-[1.5px] transition-all",
        size === "md" ? "size-[18px]" : "size-4",
        done ? "border-accent bg-accent text-accent-foreground" : cn(RING[priority], "hover:bg-accent/10"),
      )}
    >
      <Check
        className={cn("size-3 transition-opacity", done ? "opacity-100" : "opacity-0 group-hover/check:opacity-50")}
        strokeWidth={3}
      />
    </button>
  );
}
