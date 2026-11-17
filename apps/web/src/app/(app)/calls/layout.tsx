import { FeatureGate } from "@/components/feature-gate";

export default function CallsLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="calls">{children}</FeatureGate>;
}
