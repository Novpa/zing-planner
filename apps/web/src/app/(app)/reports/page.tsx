import { BarChart3 } from "lucide-react";
import { EmptyState } from "@/components/ui";

export default function ReportsPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-6 text-2xl font-semibold">Reports</h1>
      <EmptyState icon={<BarChart3 className="size-8" />} title="Coming soon">
        Hours and progress dashboards are coming in milestone 6.
      </EmptyState>
    </div>
  );
}
