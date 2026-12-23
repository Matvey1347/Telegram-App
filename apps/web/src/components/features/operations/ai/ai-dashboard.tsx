"use client";
import type { ReactNode } from "react";
import type { AiUsageDashboard } from "@telegram-system/shared";
import { Card } from "@/components/ui/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAiText } from "./ai-copy";
import { aiDisplayMoney } from "./ai-format";
import { AiSpendingBreakdown } from "./ai-spending-breakdown";

export function AiDashboard({
  data,
  monthlyLimit,
}: {
  data: AiUsageDashboard;
  monthlyLimit: ReactNode;
}) {
  const t = useAiText();
  const ru = useOptionalI18n()?.locale === "ru";
  const cards = [
    ["Today", data.summary.today],
    ["7 days", data.summary.sevenDays],
    ["This month", data.summary.month],
  ] as const;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-2">
        {cards.map(([label, totals]) => (
          <Card key={label} className="min-w-0">
            <div className="text-sm text-neutral-400">{t(label)}</div>
            <div className="mt-2 text-lg font-semibold tabular-nums">
              {aiDisplayMoney(totals.knownCost)}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-neutral-400">
              {ru ? `${totals.requests} запр.` : `${totals.requests} requests`}
              {totals.unpricedRequests > 0 ? (
                <span className="whitespace-nowrap text-amber-300">
                  {ru
                    ? `${totals.unpricedRequests} без цены`
                    : `${totals.unpricedRequests} unpriced`}
                </span>
              ) : null}
            </div>
          </Card>
        ))}
      </div>
      {monthlyLimit}
      <AiSpendingBreakdown data={data} />
    </div>
  );
}
