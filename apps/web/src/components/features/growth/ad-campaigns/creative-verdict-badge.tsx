"use client";
import type { CreativeVerdict } from "@/lib/api-types/growth/ad-campaigns";
import { useCampaignText } from "./use-campaign-text";

const view: Record<CreativeVerdict, { label: string; cls: string; title: string }> = {
  good: { label: "Creative: good", cls: "border-emerald-700 bg-emerald-950/20 text-emerald-200", title: "Funnel conversion and cost are above the documented thresholds." },
  bad: { label: "Creative: bad", cls: "border-rose-700 bg-rose-950/20 text-rose-200", title: "Funnel conversion or cost is below the documented thresholds." },
  insufficient_data: { label: "Creative: not enough data", cls: "border-slate-700 bg-slate-950/30 text-slate-300", title: "Too few views or requests for a verdict." },
};

export function CreativeVerdictBadge({ verdict }: { verdict?: CreativeVerdict | null }) {
  const t = useCampaignText();
  const v = view[verdict ?? "insufficient_data"];
  return (
    <span className={`inline-flex rounded border px-1.5 py-0.5 text-[11px] leading-tight ${v.cls}`} title={t(v.title)}>
      {t(v.label)}
    </span>
  );
}
