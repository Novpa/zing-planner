import { FeatureGate } from "@/components/feature-gate";

export default function TimeLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="time">{children}</FeatureGate>;
}
