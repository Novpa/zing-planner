import { CheckSquare } from "lucide-react";
import { EmptyState } from "@/components/ui";

export default function TasksPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-6 text-2xl font-semibold">Tasks</h1>
      <EmptyState icon={<CheckSquare className="size-8" />} title="Coming soon">
        Projects, tasks, and quick-add are coming in milestone 2.
      </EmptyState>
    </div>
  );
}
