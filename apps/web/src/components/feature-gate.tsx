"use client";

import { Lock } from "lucide-react";
import { FEATURES, type Feature } from "@orbit/shared";
import { useMe } from "@/lib/auth";
import { EmptyState } from "./ui";

/** A part of Zing Planner the company may not have: it isn't shown at all, not even briefly, until "me" says it's on. */
export function FeatureGate({ feature, children }: { feature: Feature; children: React.ReactNode }) {
  const { data: me } = useMe();
  if (!me) return null;
  if (!me.company.features.includes(feature)) {
    return (
      <EmptyState icon={<Lock className="size-6" />} title={`${FEATURES[feature].label} isn't available for ${me.company.name}`}>
        Ask the person who set up Zing Planner for your company if you need it.
      </EmptyState>
    );
  }
  return children;
}
