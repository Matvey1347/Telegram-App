"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Calendar, Settings, X } from "lucide-react";
import type { AiUsageDashboard } from "@telegram-system/shared";
import { CardActionsMenu, CardMenuAction } from "@/components/ui/card-actions-menu";
import { Button, Card, Modal, Row } from "@/components/ui/v2/primitives";
import { aiApi } from "@/lib/features/operations/ai-api";
import { aiKeys, aiQueryPolicy } from "@/lib/features/operations/ai-query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAiText } from "../ai-copy";
import { aiDisplayMoney, aiMoney } from "../ai-format";
import type { AiPeriod } from "../ai-period-filter";
import { AiSpendingBreakdown } from "../ai-spending-breakdown";

const day = (value: string) => value.split("-").reverse().join(".");

export function AiPeriodMenu({ chosen, onOpen, onClear }: { chosen: AiPeriod | null; onOpen: () => void; onClear: () => void }) {
  const t = useAiText();
  const ru = useOptionalI18n()?.locale === "ru";
  return (
    <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
      {chosen && (
        <Button variant="secondary" onClick={onClear}>
          {day(chosen.from)} – {day(chosen.to)}<X size={16} aria-hidden />
        </Button>
      )}
      <CardActionsMenu label={ru ? "Ещё" : "More"} triggerClassName="nx-more">
        <CardMenuAction className="min-h-11" label={t("Period")} icon={<Calendar size={16} />} onClick={onOpen} />
      </CardActionsMenu>
    </div>
  );
}

export function AiSummaryRows({ summary }: { summary: AiUsageDashboard["summary"] }) {
  const t = useAiText();
  const ru = useOptionalI18n()?.locale === "ru";
  const rows = [["Today", summary.today], ["7 days", summary.sevenDays], ["This month", summary.month]] as const;
  return (
    <Card className="!py-1">
      {rows.map(([label, totals]) => (
        <Row
          key={label}
          title={t(label)}
          caption={ru ? `${totals.requests} запр.` : `${totals.requests} requests`}
          amount={aiDisplayMoney(totals.knownCost)}
          status={totals.unpricedRequests > 0 && (
            <span className="text-[13px] font-normal text-amber-300">
              {ru ? `${totals.unpricedRequests} без цены` : `${totals.unpricedRequests} unpriced`}
            </span>
          )}
        />
      ))}
    </Card>
  );
}

/** The limit is one row, as in the prototype; its form opens in a sheet. */
export function AiLimitRow({ workspaceId, reached, children }: { workspaceId: string; reached: boolean; children: ReactNode }) {
  const t = useAiText();
  const ru = useOptionalI18n()?.locale === "ru";
  const [open, setOpen] = useState(false);
  // Shares the cache of the form inside: no extra request.
  const query = useQuery({
    queryKey: aiKeys.configuration(workspaceId),
    queryFn: () => aiApi.configuration(workspaceId),
    enabled: !!workspaceId,
    ...aiQueryPolicy,
  });
  const budget = query.data?.settings.monthlyBudget;
  return (
    <>
      <Card className="!py-1">
        <button type="button" aria-label={t("Monthly limit")} onClick={() => setOpen(true)} className="block w-full text-left">
          <Row
            avatar={<span className="grid size-10 place-items-center rounded-xl bg-neutral-800"><Settings size={18} aria-hidden /></span>}
            title={t("Monthly limit")}
            caption={reached && <span className="text-amber-300">{ru ? "Лимит достигнут" : "The limit is reached"}</span>}
            amount={budget != null ? aiMoney(budget) : query.data ? t("Not set") : "…"}
          />
        </button>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={t("Monthly limit")} closeLabel={ru ? "Закрыть" : "Close"}>
        {children}
      </Modal>
    </>
  );
}

export function AiDashboardV2({ data, monthlyLimit, workspaceId }: { data: AiUsageDashboard; monthlyLimit: ReactNode; workspaceId: string }) {
  const reached = data.budgets.some(({ scope, period, exhausted }) => scope === "WORKSPACE" && period === "MONTH" && exhausted);
  return (
    <div className="space-y-4">
      <AiSummaryRows summary={data.summary} />
      <AiLimitRow workspaceId={workspaceId} reached={reached}>{monthlyLimit}</AiLimitRow>
      <AiSpendingBreakdown data={data} />
    </div>
  );
}
