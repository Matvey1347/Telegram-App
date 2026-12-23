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

function sumChannelCosts(costs: string[]) {
  const scale = BigInt(1_000_000_000_000);
  const sum = costs.reduce((total, cost) => {
    const [whole, fraction = ""] = cost.split(".");
    return total + BigInt(whole) * scale + BigInt(fraction.padEnd(12, "0"));
  }, BigInt(0));
  return `${sum / scale}.${String(sum % scale).padStart(12, "0")}`;
}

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
  const summaryModes = postingModeRows(data.byPostingMode ?? []);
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
  const percent = (value: number | null) => value == null ? "—" : `${new Intl.NumberFormat(ru ? "ru" : "en", { maximumFractionDigits: 1 }).format(value)}%`;

  return (
    <Card className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="space-y-3">
        <DashboardMixChart
          title={t("AI spend by product", "Расходы AI по продуктам")}
          format={(amount) => aiDisplayMoney(amount.toFixed(12))}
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
        <p className="text-xs text-neutral-400">
          {t("Finance bot costs are estimated from recorded usage and included in the totals above. Workspace AI spending limits do not apply to them.", "Стоимость запросов финансового бота оценивается по записям использования и входит в итоги выше. Лимиты AI рабочего пространства на неё не действуют.")}
        </p>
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
                      {aiDisplayMoney(row?.knownCost ?? "0").replace(/\.00$/, "")}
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
                "Subscription requests are priced by API tariffs for comparison and are not charged. A picture is an estimate. The totals above include them.",
                "Запросы подписки посчитаны по тарифам API для сравнения, деньги за них не списываются. Картинка считается по оценке. Они входят в итоги выше.",
              )}
            </p>
          </section>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-400">
          {data.byExecution?.map((row) => (
            <span key={row.source}>
              {row.source === "LOCAL" ? t("Local", "Локально") : t("Production", "Продакшен")} · {aiDisplayMoney(row.knownCost)} · {row.requests}
            </span>
          ))}
        </div>
      </div>
      <div className="min-w-0">
        <h3 className="font-semibold">{t("Channel AI spend", "Расходы AI по каналам")}</h3>
        <p className="mt-1 text-xs text-neutral-400">
          {t(
            "One draft can use several paid requests for planning, text, review and images, even if it is never published.",
            "Подготовка черновика может включать несколько платных запросов на план, текст, проверку и изображение, даже если пост не опубликован.",
          )}
        </p>
        {summaryModes.length > 0 && <section aria-label={t("All channels by mode", "Все каналы по режимам")} className="mt-3 rounded-lg border border-neutral-800 px-3">
          <h4 className="pt-2 text-sm font-medium">{t("All channels by mode", "Все каналы по режимам")}</h4>
          <dl className="divide-y divide-neutral-800 text-sm">{summaryModes.map(modeRow)}</dl>
        </section>}
        {sortedChannels.length ? <div className="mt-2 space-y-2">
          {sortedChannels.map((rows) => {
            const [channel] = rows;
            const total = sumChannelCosts(rows.map((row) => row.knownCost));
            return <details key={channel.channelId} className="group rounded-lg border border-neutral-800">
              <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3 py-2 text-sm marker:hidden">
                <IconAvatar icon={channel.iconPresentation} label={channel.title} decorative size="sm" />
                <span className="min-w-0 grow truncate font-medium">{channel.title}</span>
                <span className="shrink-0 font-semibold tabular-nums">{aiDisplayMoney(total)}</span>
                <ChevronDown size={15} aria-hidden="true" className="shrink-0 text-neutral-400 group-open:rotate-180" />
              </summary>
              <dl className="divide-y divide-neutral-800 border-t border-neutral-800 px-3 text-sm">
                {postingModeRows(rows).map(modeRow)}
              </dl>
            </details>;
          })}
        </div> : <p className="mt-2 text-sm text-neutral-400">{t("No channel usage in this period.", "За этот период операций по каналам нет.")}</p>}
      </div>
    </Card>
  );
}
