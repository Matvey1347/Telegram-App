import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  AiPostingUsageMode,
  TelegramAiPostingAnalytics,
} from "@telegram-system/shared";
import { api } from "@/lib/api";
import { telegramAiPostingKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { ErrorState } from "@/components/ui/primitives";

export const aiPostingMoney = (amount: string, ru: boolean) =>
  new Intl.NumberFormat(ru ? "ru" : "en", { style: "currency", currency: "USD", maximumFractionDigits: 4 }).format(Number(amount));

export function AiPostingCosts({ channelId }: { channelId: string }) {
  const [open, setOpen] = useState(false);
  const ru = useOptionalI18n()?.locale === "ru";
  const t = (en: string, local: string) => ru ? local : en;
  const costs = useQuery({
    queryKey: telegramAiPostingKeys.costs(channelId),
    queryFn: async ({ signal }) => (await api.get<TelegramAiPostingAnalytics>(
      `/telegram-channels/${channelId}/ai-posting/autopilot/costs`, { signal },
    )).data,
    staleTime: 60_000,
    enabled: open,
  });
  const money = (amount: string | null | undefined) => amount == null ? "—" : aiPostingMoney(amount, ru);
  const data = costs.data;
  const modeCost = (mode: AiPostingUsageMode) =>
    money(data?.byMode.find((row) => row.mode === mode)?.knownCost ?? "0");
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="rounded-lg border border-neutral-800 p-3">
      <summary className="cursor-pointer text-sm font-medium">{t("AI costs · last 30 days", "Расходы AI · последние 30 дней")}</summary>
      {open && costs.isPending && <p role="status" className="mt-2 text-sm text-neutral-400">{t("Loading costs…", "Загрузка расходов…")}</p>}
      {open && costs.isError && <ErrorState className="mt-2" text={t("Could not load costs.", "Не удалось загрузить расходы.")} onRetry={() => void costs.refetch()} retryLabel={t("Retry", "Повторить")} />}
      {open && data && <>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
          {[
            [t("Autopilot", "Автопилот"), modeCost("AUTOMATIC")],
            [t("Manual generation", "Ручная генерация"), modeCost("MANUAL")],
            [t("Local generation", "Локальная генерация"), modeCost("LOCAL")],
            [t("Settings checks", "Проверки настроек"), modeCost("TEST")],
            [t("Rejected drafts", "Отклонённые черновики"), money(data.rejectedTests.knownCost)],
            [t("Failed requests", "Запросы с ошибками"), money(data.expenses.failedKnownCost)],
            [t("Retries", "Повторные попытки"), money(data.expenses.retryKnownCost)],
            [t("Ready drafts generated", "Создано готовых черновиков"), data.readyPosts],
            [t("Average direct cost per ready post", "Средняя прямая цена готового поста"), money(data.costPerReadyPost)],
            [t("Total spend per ready post", "Все расходы на один готовый пост"), money(data.totalCostPerReadyPost)],
          ].map(([label, value]) => <div key={label}><dt className="text-neutral-400">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}
        </dl>
        {data.readyPostsWithCostBreakdown < data.readyPosts && <p className="mt-2 text-xs text-neutral-400">
          {t("Direct cost uses posts with a saved cost breakdown", "Прямая цена рассчитана по постам с сохранённой разбивкой")} · {data.readyPostsWithCostBreakdown} / {data.readyPosts}
        </p>}
        <p className="mt-3 text-xs text-neutral-400">
          {t("Total spend per ready post includes checks, failed attempts and planning. Only known costs are included. Failed requests and retries can overlap. ChatGPT subscription work is included by API tariffs and is not charged.", "Полная цена включает проверки, неудачные попытки и планирование. В сумме только учтённые расходы. Ошибки и повторы могут пересекаться. Работа подписки ChatGPT входит по тарифам API, деньги за неё не списываются.")}
          {data.expenses.unpricedOperations > 0 && ` ${t("Operations without a confirmed price", "Операций без подтверждённой цены")} · ${data.expenses.unpricedOperations}`}
        </p>
      </>}
    </details>
  );
}
