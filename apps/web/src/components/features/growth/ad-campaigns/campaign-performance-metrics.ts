import { classifyCampaignCpa } from "@telegram-system/shared";
import { convertMoney } from "@/lib/features/finance/money";
import type { UiText } from "@/i18n/ui-text";
import type { AdCampaign, AdCampaignKpiStatus, ExchangeRate } from "@/lib/api";

export function formatMetric(value: unknown, decimals = 0) {
  if (value == null || !Number.isFinite(Number(value))) return "-";
  return Number(value).toLocaleString(undefined, {
    maximumFractionDigits: decimals,
    minimumFractionDigits: decimals,
  });
}

export function formatPercent(value: unknown, decimals = 1) {
  if (value == null || !Number.isFinite(Number(value))) return "-";
  return `${formatMetric(value, decimals)}%`;
}

export function numberOrNull(value: unknown) {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function effectiveCampaignKpiStatus(
  campaign: AdCampaign,
  costPerJoined: number | null,
  rates: ExchangeRate[] | undefined,
): AdCampaignKpiStatus {
  const channel = campaign.telegramChannel;
  if (!channel) return "unknown";
  const kpiCurrency = channel.kpiCurrency;
  const cpaInKpiCurrency = kpiCurrency
    ? convertMoney(costPerJoined, campaign.currency, kpiCurrency, rates)
    : costPerJoined;
  return classifyCampaignCpa(cpaInKpiCurrency, {
    targetCpaFrom: numberOrNull(channel.targetCpaFrom),
    targetCpa: numberOrNull(channel.targetCpa),
    acceptableCpaFrom: numberOrNull(channel.acceptableCpaFrom),
    acceptableCpa: numberOrNull(channel.acceptableCpa),
    stopCpaFrom: numberOrNull(channel.stopCpaFrom) ?? numberOrNull(channel.stopCpa),
  });
}

function hasValue(value: unknown) {
  return value != null && Number.isFinite(Number(value));
}

export function campaignMetrics(campaign: AdCampaign) {
  const metrics = [
    {
      label: "New subs",
      value: campaign.newSubscribers,
      format: (value: unknown) => formatMetric(value),
    },
    {
      label: "Raw uplift",
      value: campaign.rawActiveSubscribersFromAd,
      format: (value: unknown) => formatMetric(value),
    },
    {
      label: "Active CPA",
      value: campaign.cappedActiveCpa ?? campaign.activeCpa,
      format: (value: unknown) => formatMetric(value, 2),
    },
    {
      label: "Retention 7d",
      value: campaign.retention7d,
      format: (value: unknown) => formatPercent(value),
    },
  ];

  return metrics
    .filter((metric) => hasValue(metric.value))
    .map((metric) => ({
      label: metric.label,
      value: metric.format(metric.value),
    }));
}

export function kpiMetricTextClass(status?: AdCampaignKpiStatus | null) {
  if (status === "good") return "text-emerald-300";
  if (status === "acceptable") return "text-yellow-200";
  if (status === "bad") return "text-rose-200";
  return "text-white";
}

export function performanceCardClass(status?: AdCampaignKpiStatus | null) {
  if (status === "good") return "border-emerald-700/70 bg-emerald-950/20";
  if (status === "acceptable") return "border-yellow-700/70 bg-yellow-950/20";
  if (status === "bad") return "border-rose-700/70 bg-rose-950/20";
  return "border-slate-800 bg-slate-950/40";
}

const admissionQualityReasons: Record<string, string> = {
  bootstrapped_from_first_snapshot: "Result is reconstructed from the first available invite-link measurement.",
  using_earliest_observed_metrics: "Uses the earliest available post measurements.",
  missing_pre_admission_post_metrics: "Not enough historical post measurements.",
};

export function admissionDataQualityMessage(reason: string | null | undefined, tx: UiText) {
  const known = (reason ?? "").split("; ").map((item) => admissionQualityReasons[item]).filter(Boolean);
  return known.map((text) => tx(text)).join(" ") || null;
}
