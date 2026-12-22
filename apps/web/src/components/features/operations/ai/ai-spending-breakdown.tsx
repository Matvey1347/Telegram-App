import { Bot, ChevronDown, Radio, Sparkles } from "lucide-react";
import type { AiUsageDashboard } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Card } from "@/components/ui/primitives";
import { DashboardMixChart } from "../dashboard/dashboard-mix-chart";
import { aiDisplayMoney } from "./ai-format";
import { useOptionalI18n } from "@/providers/i18n-provider";

type PostingUsage = NonNullable<AiUsageDashboard["byPostingMode"]>[number];

function postingModeRows(rows: PostingUsage[]): PostingUsage[] {
  if (!rows.length) return [];
  return (["AUTOMATIC", "MANUAL", "LOCAL", "TEST", "OTHER"] as const).flatMap((mode) => {
    const row = rows.find((item) => item.mode === mode);
    if (row) return [row];
    return mode !== "AUTOMATIC" && mode !== "MANUAL" ? [] : [{ mode, requests: 0, knownCost: "0", unpricedRequests: 0 }];
  });
}

const SCALE = BigInt(1_000_000_000_000);
function costUnits(costs: string[]) {
  return costs.reduce((total, cost) => {
    const [whole, fraction = ""] = cost.split(".");
    return total + BigInt(whole) * SCALE + BigInt(fraction.padEnd(12, "0"));
  }, BigInt(0));
}
const unitsMoney = (units: bigint) =>
  aiDisplayMoney(`${units / SCALE}.${String(units % SCALE).padStart(12, "0")}`);
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const shortDay = (value: string) => value.slice(0, 10).split("-").reverse().join(".");

export function AiSpendingBreakdown({ data }: { data: AiUsageDashboard }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const t = (en: string, local: string) => ru ? local : en;
  const productLabels = {
    CHANNELS: [t("Channels", "Каналы"), Radio, "#38bdf8"],
    FINANCE_BOT: [t("Finance bot", "Финансовый бот"), Bot, "#34d399"],
    OTHER: [t("Other AI features", "Другие функции AI"), Sparkles, "#a78bfa"],
  } as const;
  const modes = {
    MANUAL: t("Manual generation", "Ручная генерация"),
    LOCAL: t("Local generation", "Локальная генерация"),
    TEST: t("Settings checks", "Проверки настроек"),
    AUTOMATIC: t("Autopilot", "Автопилот"),
    OTHER: t("Other / unclassified", "Прочее / без режима"),
  };
  const requestCount = (requests: number) => t(`${requests} requests`, `${requests} запр.`);
  const unpriced = (count: number) => t(`${count} unpriced`, `${count} без цены`);
  const modeRow = (row: PostingUsage) => (
    <div key={row.mode} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
      <dt>{modes[row.mode]} <span className="text-xs text-neutral-400">· {requestCount(row.requests)}</span></dt>
      <dd className="font-medium tabular-nums">
        {aiDisplayMoney(row.knownCost)}
        {row.unpricedRequests > 0 && <span className="ml-2 text-xs text-amber-300">{unpriced(row.unpricedRequests)}</span>}
      </dd>
    </div>
  );
  const products = data.byProduct ?? [];
  const channels = new Map<string, NonNullable<AiUsageDashboard["byPostingChannel"]>>();
  for (const row of data.byPostingChannel ?? []) {
    const existing = channels.get(row.channelId);
    if (existing) existing.push(row);
    else channels.set(row.channelId, [row]);
  }
  const sortedChannels = [...channels.values()].sort(([a], [b]) => a.title.localeCompare(b.title));
  // The chart works with doubles; the text keeps the exact amounts behind them.
  const exactCosts = new Map(products.map(({ knownCost }) => [Number(knownCost), aiDisplayMoney(knownCost)]));
  exactCosts.set(0, aiDisplayMoney("0"));
  const productsTotal = unitsMoney(costUnits(products.map(({ knownCost }) => knownCost)));
  // Channel spend recorded before attribution existed must stay visible.
  const channelRows = data.byPostingChannel ?? [];
  const channelsTotal = products.find(({ product }) => product === "CHANNELS");
  const costGap = costUnits([channelsTotal?.knownCost ?? "0"]) - costUnits(channelRows.map((row) => row.knownCost));
  const unassigned = {
    requests: (channelsTotal?.requests ?? 0) - sum(channelRows.map((row) => row.requests)),
    unpriced: (channelsTotal?.unpricedRequests ?? 0) - sum(channelRows.map((row) => row.unpricedRequests)),
    cost: costGap > BigInt(0) ? costGap : BigInt(0),
  };
  const percent = (value: number | null) => value == null ? "—" : `${new Intl.NumberFormat(ru ? "ru" : "en", { maximumFractionDigits: 1 }).format(value)}%`;

  return (
    <Card>
      {data.from && data.to ? (
        <p className="mb-3 text-sm text-neutral-400">
          {t("Period", "Период")}: {shortDay(data.from)} – {shortDay(data.to)}
        </p>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="space-y-3">
        <DashboardMixChart
          title={t("AI spend by product", "Расходы AI по продуктам")}
          format={(amount) => exactCosts.get(amount) ?? productsTotal}
          percent={percent}
          segments={Object.entries(productLabels).map(([key, [label, Icon, color]]) => {
            const row = products.find(({ product }) => product === key);
            return {
              key, label, Icon, color, value: Number(row?.knownCost ?? 0),
              detail: row
                ? <>{requestCount(row.requests)}{row.unpricedRequests > 0 && <> · {unpriced(row.unpricedRequests)}</>}</>
                : t("No receipts", "Нет операций"),
            };
          })}
        />
        {data.byProvider?.some(({ provider }) => provider === "chatgpt") && (
          <section aria-label={t("Paid by", "Чем оплачено")} className="rounded-lg border border-neutral-800 px-3">
            <h4 className="pt-2 text-sm font-medium">{t("Paid by", "Чем оплачено")}</h4>
            <dl className="divide-y divide-neutral-800 text-sm">
              {(["openai", "chatgpt"] as const).map((provider) => {
                const row = data.byProvider?.find((item) => item.provider === provider);
                return (
                  <div key={provider} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
                    <dt>
                      {provider === "openai" ? t("API key", "Ключ API") : t("ChatGPT subscription", "Подписка ChatGPT")}{" "}
                      <span className="text-xs text-neutral-400">· {requestCount(row?.requests ?? 0)}</span>
                    </dt>
                    <dd className="font-medium tabular-nums">
                      {aiDisplayMoney(row?.knownCost ?? "0")}
                      {/* A subscription request without a price took no money, so only the key can hide a charge. */}
                      {provider === "openai" && row && row.unpricedRequests > 0 && (
                        <span className="ml-2 text-xs text-amber-300">{unpriced(row.unpricedRequests)}</span>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
            <p className="pb-2 text-xs text-neutral-400">
              {t(
                "The subscription is priced by API tariffs for comparison and is not charged.",
                "Подписка посчитана по тарифам API для сравнения, деньги не списываются.",
              )}
            </p>
          </section>
        )}
      </div>
      <div className="min-w-0">
        <h3 className="font-semibold">{t("Channel AI spend", "Расходы AI по каналам")}</h3>
        {sortedChannels.length || unassigned.requests > 0 ? <div className="mt-2 space-y-2">
          {sortedChannels.map((rows) => {
            const [channel] = rows;
            const missing = sum(rows.map((row) => row.unpricedRequests));
            return <details key={channel.channelId} className="group rounded-lg border border-neutral-800">
              <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3 py-2 text-sm marker:hidden">
                <IconAvatar icon={channel.iconPresentation} label={channel.title} decorative size="sm" />
                <span className="min-w-0 grow truncate font-medium">{channel.title}</span>
                {missing > 0 && <span className="shrink-0 text-xs text-amber-300">{unpriced(missing)}</span>}
                <span className="shrink-0 font-semibold tabular-nums">{unitsMoney(costUnits(rows.map((row) => row.knownCost)))}</span>
                <ChevronDown size={15} aria-hidden="true" className="shrink-0 text-neutral-400 group-open:rotate-180" />
              </summary>
              <dl className="divide-y divide-neutral-800 border-t border-neutral-800 px-3 text-sm">
                {postingModeRows(rows).map(modeRow)}
              </dl>
            </details>;
          })}
          {unassigned.requests > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-lg border border-neutral-800 px-3 py-2 text-sm">
              <span>{t("Without a channel", "Без привязки к каналу")} <span className="text-xs text-neutral-400">· {requestCount(unassigned.requests)}</span></span>
              <span className="font-semibold tabular-nums">
                {unassigned.unpriced > 0 && <span className="mr-2 text-xs font-normal text-amber-300">{unpriced(unassigned.unpriced)}</span>}
                {unitsMoney(unassigned.cost)}
              </span>
            </div>
          )}
        </div> : <p className="mt-2 text-sm text-neutral-400">{t("No channel usage in this period.", "За этот период операций по каналам нет.")}</p>}
      </div>
      </div>
    </Card>
  );
}
