import { FeatureGate } from "@/components/feature-gate";

export default function DonorsLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="donors">{children}</FeatureGate>;
}
