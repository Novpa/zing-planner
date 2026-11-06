"use client";

import { Sun } from "lucide-react";
import { useMe } from "@/lib/auth";
import { EmptyState } from "@/components/ui";

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default function TodayPage() {
  const { data: me } = useMe();
  const now = new Date();

  return (
    <div className="mx-auto max-w-5xl">
      <p className="text-sm text-muted">{now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</p>
      <h1 className="mb-6 text-2xl font-semibold">
        {greeting(now.getHours())}
        {me ? `, ${me.name.split(" ")[0]}` : ""}
      </h1>
      <EmptyState icon={<Sun className="size-8" />} title="Your day will live here">
        Today&apos;s tasks, your schedule, and the running timer arrive in the next milestones.
      </EmptyState>
    </div>
  );
}
