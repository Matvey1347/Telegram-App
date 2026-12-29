import {
  currencyPresentation,
  type DashboardPostcardEvidence,
} from "@telegram-system/shared";
import { formatDate } from "@/lib/date-format";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { formatFinanceDisplayAmount, formatRate } from "@/lib/features/finance/money";
import { TestFold } from "./dashboard-test-fold";

type Report = DashboardPostcardEvidence["periodReport"];

function reasonText(reason: string | null | undefined, ru: boolean) {
  const reasons: Record<string, [string, string]> = {
    no_posts: ["нет постов ВП", "no cross-promotion posts"],
    missing_post: [
      "пост ВП недоступен",
      "a cross-promotion post is unavailable",
    ],
    missing_snapshots: ["не хватает снимков", "snapshots are missing"],
    inconsistent_snapshots: [
      "счётчик просмотров уменьшился",
      "a view counter decreased",
    ],
    no_observation: ["нет наблюдений", "no observations"],
    no_expenses: ["нет данных о расходах", "no expense data"],
    no_access: ["нет доступа к финансам", "finance access is unavailable"],
    exchange_rate_unavailable: [
      "нет курса валют",
      "exchange rate is unavailable",
    ],
    partial_views: [
      "просмотры посчитаны не по всем постам",
      "views are not counted for every post",
    ],
    ratio: [
      "нужны расходы и положительное число заявок или просмотров",
      "expense data and a positive lead or view count are required",
    ],
  };
  return (
    reasons[reason ?? ""]?.[ru ? 0 : 1] ??
    (ru
      ? "нет доступа к аналитике или данные не собраны"
      : "analytics access is unavailable or data has not been collected")
  );
}

/** The figures of the report as label and value; a missing one says why. */
export function useTheoryReportItems(report: Report | undefined, ru: boolean) {
  const rates = useFinanceDisplay().rates;
  const number = (value: number) =>
    new Intl.NumberFormat(ru ? "ru-RU" : "en-US").format(value);
  const result = report?.postcardResult;
  if (result) {
    const unknown = ru ? "Нет данных" : "No data";
    const date = (value: string) => new Intl.DateTimeFormat(ru ? "ru-RU" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`)).replace(".", "");
    const count = (value: number | null) => value == null ? unknown : number(value);
    return [
      { label: ru ? "Сеть" : "Network", value: "Листівки", detail: null },
      ...result.channels.map((channel) => ({
        label: channel.title,
        value: `${count(channel.startCount)} → ${count(channel.currentCount)}`,
        detail: `${channel.startDate ? date(channel.startDate) : date(result.startedOn)} → ${ru ? "сейчас" : "now"}`,
      })),
      {
        label: ru ? "Сейчас ждут заявок по ссылкам ВП" : "Requests now waiting on cross-promotion links",
        value: count(result.waiting),
        detail: result.beforeStart ? (ru ? `до ${date(result.startedOn)} уже ждали ${number(result.beforeStart)}` : `${number(result.beforeStart)} already waited before ${date(result.startedOn)}`) : null,
      },
      { label: ru ? "ВП, по которым пока нет данных" : "Cross-promotions without data", value: number(result.missingPromotions), detail: null },
    ].map((item) => ({ ...item, main: true }));
  }

  const missing = (reason?: string | null) =>
    `${ru ? "Нет данных" : "No data"}: ${reasonText(reason, ru)}`;
  const money = (value: number | null | undefined) =>
    value == null || !report
      ? null
      : formatFinanceDisplayAmount(value, report.currency, rates, undefined, ru ? "Курс недоступен" : "Exchange rate unavailable");
  const unitMoney = (value: number | null | undefined) =>
    value == null || !report
      ? null
      : `${value > 0 && value < 1e-10 ? "<0.0000000001" : formatRate(value)} ${currencyPresentation(report.currency).symbol}`;
  const estimatedMoney = (value: string | null) =>
    value && report?.viewsEstimated ? `≈ ${value}` : value;
  const approximation = report?.viewsEstimated
    ? report.viewsReason === "snapshot_after_boundary"
      ? ru
        ? `≈ оценка: снимок через ${report.viewsEstimateHours} ч после границы`
        : `≈ estimate: snapshot ${report.viewsEstimateHours} h after the boundary`
      : ru
        ? `≈ оценка: снимок за ${report.viewsEstimateHours} ч до границы`
        : `≈ estimate: snapshot ${report.viewsEstimateHours} h before the boundary`
    : null;
  const counted = report?.viewsPostsCounted;
  const total = report?.viewsPostsTotal;
  const partial =
    report?.views != null && counted != null && total != null && counted < total
      ? ru
        ? `по ${counted} из ${total} постов, у ${total - counted} нет просмотров на границах периода; сумма неполная`
        : `from ${counted} of ${total} posts, ${total - counted} have no views at the period boundaries; the sum is partial`
      : null;
  const items = [
    {
      label: ru ? "Просмотры" : "Views",
      main: true,
      value: report?.views == null ? null : number(report.views),
      reason: report?.viewsReason,
      detail: [partial, approximation].filter(Boolean).join(" · ") || null,
    },
    {
      label: ru ? "Заявки" : "Leads",
      main: true,
      value: report?.leads == null ? null : number(report.leads),
      reason: report?.leadsReason,
    },
    {
      label: ru ? "Потрачено" : "Spent",
      value: money(report?.cost),
      reason: report?.costReason,
    },
    {
      label: ru ? "Отписались с ВП" : "Unsubscribed from cross-promotion",
      main: true,
      value: report?.left == null ? null : number(report.left),
      reason: report?.leftReason,
    },
    {
      label: ru ? "Цена заявки" : "Cost per lead",
      value: unitMoney(report?.costPerLead),
      reason: "ratio",
    },
    {
      label: ru ? "Цена просмотра" : "Cost per view",
      value: estimatedMoney(unitMoney(report?.costPerView)),
      reason: partial ? "partial_views" : "ratio",
    },
    {
      label: ru ? "Цена за 1000 просмотров" : "Cost per 1,000 views",
      value: estimatedMoney(unitMoney(report?.costPerThousandViews)),
      reason: partial ? "partial_views" : "ratio",
    },
  ];
  return items.map(({ label, value, reason, detail, main }) => ({ label, main: Boolean(main), value: value ?? missing(reason), detail }));
}

function Figures({ items }: { items: ReturnType<typeof useTheoryReportItems> }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {items.map(({ label, value, detail }) => (
        <div key={label} className="min-w-0 space-y-1">
          <p className="text-xs text-neutral-400">{label}</p>
          <p className="break-words text-sm tabular-nums text-neutral-100">
            {value}
          </p>
          {detail && <p className="text-xs text-neutral-400">{detail}</p>}
        </div>
      ))}
    </div>
  );
}

export function TheoryPeriodReport({
  from,
  endedOn,
  report,
  ru,
}: {
  from: string;
  endedOn: string | null;
  report?: Report;
  ru: boolean;
}) {
  const date = (value: string) => formatDate(value, ru ? "ru" : "en", "UTC");
  const items = useTheoryReportItems(report, ru);
  return (
    <section
      aria-label={ru ? "Итоги ВП" : "Cross-promotion results"}
      className="space-y-3 border-t border-neutral-800 pt-3"
    >
      <p className="text-sm text-neutral-300">
        {ru
          ? `с ${date(from)} по ${endedOn ? date(endedOn) : "сегодня"}`
          : `from ${date(from)} to ${endedOn ? date(endedOn) : "today"}`}
      </p>
      <Figures items={items.filter((item) => item.main)} />
      {items.some((item) => !item.main) && (
        <TestFold title={ru ? "Расходы и цены" : "Spending and prices"}>
          <Figures items={items.filter((item) => !item.main)} />
        </TestFold>
      )}
    </section>
  );
}
