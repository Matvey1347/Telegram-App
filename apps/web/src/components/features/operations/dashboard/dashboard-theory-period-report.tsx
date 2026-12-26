import {
  currencyPresentation,
  type DashboardPostcardEvidence,
} from "@telegram-system/shared";
import { formatDate } from "@/lib/date-format";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { formatFinanceDisplayAmount, formatRate } from "@/lib/features/finance/money";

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
    const people = (count: number) => new Intl.PluralRules("ru").select(count) === "one" ? "человека" : "человек";
    const observed = result.observedFrom && result.observedTo
      ? new Intl.DateTimeFormat(ru ? "ru-RU" : "en-GB", { timeZone: "Europe/Kyiv", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }).formatRange(new Date(result.observedFrom), new Date(result.observedTo))
      : null;
    const unknown = ru ? "Нет данных" : "No data";
    const counterDetail = ru
      ? `По счётчикам ссылок${observed ? ` на ${observed}` : ""}; доступно ${result.knownLinks} из ${result.totalLinks} ссылок. Размещения партнёра учтены по плану. Один человек мог подать заявку по нескольким ссылкам; отклонённые и отозванные заявки не видны. Данные могут включать время вне периода.`
      : `Link counters${observed ? ` observed ${observed}` : ""}; ${result.knownLinks} of ${result.totalLinks} links have data. Partner placements are based on the plan. One person may request through multiple links; declined and withdrawn requests are unavailable. Counters may include time outside the period.`;
    const daysDetail = ru
      ? `Данные с ${result.availableFrom ?? "—"} по ${result.through ?? "—"}; полных дней с данными: ${result.observedDays} из ${result.expectedDays}.${result.periodComplete ? "" : " Текущий день не включён."}`
      : `Data from ${result.availableFrom ?? "—"} through ${result.through ?? "—"}; ${result.observedDays} of ${result.expectedDays} complete days have data.${result.periodComplete ? "" : " Today is excluded."}`;
    const balance = result.coverageComplete && result.pending != null && result.departures != null && result.admitted != null && result.knownLinks === result.totalLinks
      ? (ru
        ? `${result.admitted === 0 ? (result.departures > 0 ? "Впущенных пока нет, отписки каналов пока не покрыты." : "Впущенных пока нет.") : `Впущено ${number(result.admitted)}.`} Если впустить ещё и всех ожидающих, это не больше ${number(result.pending + result.admitted)} ${people(result.pending + result.admitted)} против ${number(result.departures)} отписок.`
        : `${result.admitted === 0 ? (result.departures > 0 ? "No one has been admitted yet, so channel departures are not yet covered." : "No one has been admitted yet.") : `${number(result.admitted)} admitted.`} If everyone waiting is also admitted, that is at most ${number(result.pending + result.admitted)} people against ${number(result.departures)} departures.`)
      : (ru ? "Нет данных для сравнения: наблюдения неполные." : "No comparison available: observations are incomplete.");
    return [
      { label: ru ? "Отписались" : "Unsubscribed", value: result.departures == null ? unknown : number(result.departures), detail: daysDetail },
      { label: ru ? "Ожидают решения" : "Awaiting decision", value: result.pending == null ? unknown : number(result.pending), detail: counterDetail },
      ...result.promotions.map((promotion, index) => ({ label: `${ru ? "ВП" : "Cross-promotion"} ${index + 1} · ${promotion.date}`, value: promotion.pending == null ? unknown : number(promotion.pending), detail: promotion.pending == null ? (ru ? "Связь или счётчик недоступны, либо ссылка общая для нескольких ВП." : "Attribution or counter unavailable, or the link is shared by multiple promotions.") : null })),
      { label: ru ? "Впущено по ссылкам" : "Admitted through links", value: result.admitted == null ? unknown : number(result.admitted), detail: counterDetail },
      { label: ru ? "Предварительно" : "Preliminary", value: balance, detail: ru ? "Это предел по ожидающим заявкам, а не результат теста." : "This is an upper bound for pending requests, not the test result." },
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
      value: report?.views == null ? null : number(report.views),
      reason: report?.viewsReason,
      detail: [partial, approximation].filter(Boolean).join(" · ") || null,
    },
    {
      label: ru ? "Заявки" : "Leads",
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
  return items.map(({ label, value, reason, detail }) => ({ label, value: value ?? missing(reason), detail }));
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
    </section>
  );
}
