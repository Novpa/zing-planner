"use client";

import { Lock } from "lucide-react";
import { useMe } from "@/lib/auth";
import { EmptyState } from "@/components/ui";

/** The companies console is for the platform owner only (the API enforces it too). */
export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  const { data: me } = useMe();
  if (!me) return null;
  if (!me.isSuperAdmin) return <EmptyState icon={<Lock className="size-6" />} title="Only the platform owner can open this page" />;
  return children;
}
