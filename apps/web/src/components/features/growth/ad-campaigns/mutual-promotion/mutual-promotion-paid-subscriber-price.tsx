import { currencyLabel, moneyLabel, moneyNumber } from "@/lib/features/finance/currency-label";
import type { MutualPromotionFolderListItem } from "@telegram-system/shared";
import { Tooltip } from "@/components/ui/primitives";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { useDisplayMoneyFormat } from "@/components/ui/use-display-money-format";
import { useUiText, type UiText } from "@/i18n/ui-text";

type Channel = MutualPromotionFolderListItem["channels"][number];
type KpiTone = "target" | "ok" | "stop" | "unknown";

export function MutualPromotionPaidSubscriberPrice({
  channel,
}: {
  channel: Channel;
}) {
  const tx = useUiText();
  const formatMoney = useDisplayMoneyFormat();
  const price = channel.stats.subscriberPrice;
  if (channel.role !== "PAID" || price == null || !channel.stats.currency) return <>—</>;

  const displayPrice = formatMoney(price, channel.stats.currency, "code", { compact: true });
  const tone = paidSubscriberKpiTone(channel);
  const toneClass = {
    target: "text-emerald-300",
    ok: "text-yellow-300",
    stop: "text-rose-300",
    unknown: "text-neutral-300",
  }[tone];

  return (
    <Tooltip
      content={<PaidSubscriberKpiTooltip channel={channel} tone={tone} />}
    >
      <button
        type="button"
        className={`cursor-help truncate font-semibold tabular-nums underline decoration-dotted underline-offset-2 ${toneClass}`}
        aria-label={tx("{displayPrice}. Attributed arrival KPI: {tone}", { displayPrice, tone: tx(kpiToneLabel(tone)) })}
      >
        <DisplayMoneyAmount
          money={{
            amount: String(price),
            currency: channel.stats.currency,
            rateUnavailable: channel.stats.rateUnavailable,
          }}
        />
      </button>
    </Tooltip>
  );
}

function PaidSubscriberKpiTooltip({
  channel,
  tone,
}: {
  channel: Channel;
  tone: KpiTone;
}) {
  const tx = useUiText();
  const { kpi } = channel;
  const target = rangeLabel(kpi.targetFrom, kpi.targetTo, kpi.currency, tx, "to");
  const acceptable = rangeLabel(
    kpi.acceptableFrom ?? kpi.targetTo,
    kpi.acceptableTo ?? kpi.stopFrom,
    kpi.currency,
    tx,
  );
  const stop = rangeLabel(kpi.stopFrom, kpi.stopTo, kpi.currency, tx, "from");

  return (
    <div className="w-72 space-y-2">
      <div className="font-semibold text-white">{tx("KPI ({currency})", { currency: currencyLabel(kpi.currency) })}</div>
      {kpi.rateUnavailable ? <p className="text-amber-300">{tx("Exchange rate unavailable")}</p> : null}
      <div className="flex flex-wrap gap-1.5">
        <KpiChip tone="target" label={`${tx("target")} ${target}`} />
        <KpiChip tone="ok" label={`${tx("ok")} ${acceptable}`} />
        <KpiChip tone="stop" label={`${tx("stop")} ${stop}`} />
      </div>
      <p className="text-neutral-400">
        {tx("Current result:")} <span className="text-white">{tx(kpiToneLabel(tone))}</span>
      </p>
      {channel.stats.currency !== kpi.currency ? (
        <p className="text-amber-300">
          {tx("KPI highlighting requires the price and KPI to use the same currency.")}
        </p>
      ) : null}
    </div>
  );
}

function KpiChip({
  tone,
  label,
}: {
  tone: Exclude<KpiTone, "unknown">;
  label: string;
}) {
  const className = {
    target: "border-emerald-700 bg-emerald-950/50 text-emerald-200",
    ok: "border-yellow-700 bg-yellow-950/50 text-yellow-200",
    stop: "border-rose-700 bg-rose-950/50 text-rose-200",
  }[tone];
  return (
    <span className={`rounded border px-2 py-1 ${className}`}>{label}</span>
  );
}

function paidSubscriberKpiTone(channel: Channel): KpiTone {
  const price = channel.stats.subscriberPrice;
  const { kpi } = channel;
  if (
    price == null ||
    channel.stats.currency !== kpi.currency ||
    !hasConfiguredKpi(channel)
  ) {
    return "unknown";
  }
  if (inRange(price, kpi.targetFrom, kpi.targetTo)) return "target";
  if (
    inRange(
      price,
      kpi.acceptableFrom ?? kpi.targetTo,
      kpi.acceptableTo ?? kpi.stopFrom,
      true,
    )
  ) {
    return "ok";
  }
  if (inRange(price, kpi.stopFrom, kpi.stopTo)) return "stop";
  return "unknown";
}

function hasConfiguredKpi(channel: Channel) {
  const { kpi } = channel;
  return [
    kpi.targetFrom,
    kpi.targetTo,
    kpi.acceptableFrom,
    kpi.acceptableTo,
    kpi.stopFrom,
    kpi.stopTo,
  ].some((value) => value != null);
}

function inRange(
  value: number,
  from: number | null,
  to: number | null,
  excludeEdges = false,
) {
  if (from == null && to == null) return false;
  if (from != null && (excludeEdges ? value <= from : value < from))
    return false;
  if (to != null && (excludeEdges ? value >= to : value > to)) return false;
  return true;
}

function rangeLabel(
  from: number | null,
  to: number | null,
  currency: string,
  tx: UiText,
  oneSidedPrefix?: "to" | "from",
) {
  if (from != null && to != null) {
    return `${moneyNumber(from)}–${moneyLabel(to, currency)}`;
  }
  if (to != null)
    return tx(oneSidedPrefix === "from" ? "from {price}" : "to {price}", { price: moneyLabel(to, currency) });
  if (from != null)
    return tx(oneSidedPrefix === "to" ? "to {price}" : "from {price}", { price: moneyLabel(from, currency) });
  return "—";
}

function kpiToneLabel(tone: KpiTone) {
  return {
    target: "Target",
    ok: "OK",
    stop: "Stop",
    unknown: "Not evaluated",
  }[tone];
}
