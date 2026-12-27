import type { ReactNode } from "react";
import type { AdCampaignKpiStatus } from "@/lib/api";
import { performanceCardClass } from "./campaign-performance-metrics";

export function CampaignPerformanceCard({ status, title, children, testId }: {
  status?: AdCampaignKpiStatus | null;
  title?: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div data-testid={testId} title={title} className={`campaign-performance-card w-fit max-w-full rounded-lg border p-2.5 ${performanceCardClass(status)}`}>
      {children}
    </div>
  );
}

export function CampaignPerformanceMetrics({ children }: { children: ReactNode }) {
  return (
    <div className="inline-grid grid-cols-[minmax(90px,auto)_minmax(92px,auto)_minmax(90px,auto)] gap-x-6">
      {children}
    </div>
  );
}
