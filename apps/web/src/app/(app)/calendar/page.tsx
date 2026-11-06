import { CalendarDays } from "lucide-react";
import { EmptyState } from "@/components/ui";

export default function CalendarPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-6 text-2xl font-semibold">Calendar</h1>
      <EmptyState icon={<CalendarDays className="size-8" />} title="Coming soon">
        Day, week, and month views are coming in milestone 3.
      </EmptyState>
    </div>
  );
}
