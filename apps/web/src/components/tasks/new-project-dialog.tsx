"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { useCreateProject } from "@/lib/tasks";
import { cn } from "@/lib/cn";
import { Button, Input, Label } from "@/components/ui";

const COLORS = ["#6366f1", "#0ea5e9", "#10b981", "#84cc16", "#f59e0b", "#f97316", "#ef4444", "#ec4899", "#8b5cf6", "#64748b"];

export function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(COLORS[0]);
  const create = useCreateProject();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="w-full max-w-sm rounded-xl border border-border bg-surface p-5 shadow-2xl"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ name, color }, { onSuccess: ({ project }) => onCreated(project.id) });
        }}
      >
        <h2 className="mb-4 font-semibold">New project</h2>
        <Label htmlFor="project-name">Name</Label>
        <Input id="project-name" autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        <p className="mb-2 mt-4 text-sm font-medium">Color</p>
        <div className="flex flex-wrap gap-2">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Color ${c}`}
              onClick={() => setColor(c)}
              className={cn("flex size-7 items-center justify-center rounded-full text-white", color === c && "ring-2 ring-offset-2 ring-offset-surface")}
              style={{ background: c, ["--tw-ring-color" as string]: c }}
            >
              {color === c && <Check className="size-3.5" strokeWidth={3} />}
            </button>
          ))}
        </div>
        {create.error && <p className="mt-3 text-sm text-danger">{create.error.message}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending || !name.trim()}>
            Create project
          </Button>
        </div>
      </form>
    </div>
  );
}
