import { FeatureGate } from "@/components/feature-gate";

export default function NotesLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="notes">{children}</FeatureGate>;
}
