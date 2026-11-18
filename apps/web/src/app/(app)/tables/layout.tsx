import { FeatureGate } from "@/components/feature-gate";

export default function TablesLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="tables">{children}</FeatureGate>;
}
