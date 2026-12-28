"use client";

import { currencyLabel, withCurrency } from "@/lib/features/finance/currency-label";
import type { ReactNode } from "react";
import {
  CalendarCheck2,
  CircleCheck,
  Eye,
  FilePenLine,
  UserCheck,
  UserRound,
} from "lucide-react";
import type { CurrencySettings, TelegramChannel } from "@/lib/api";
import { Tooltip } from "@/components/ui/primitives";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { audienceUnitCosts } from "./audience-unit-costs";
import { ChannelAudienceTrendButton } from "./channel-audience-trend";
import { getChannelContentHorizonIndicator } from "./channel-booking-indicator";
import { ChannelPaybackStatus } from "./channel-payback-status";
import { useUiLocale, useUiText } from "@/i18n/ui-text";

function number(value: unknown, digits = 0) {
  const parsed = Number(value);
  const hasFraction =
    digits > 0 &&
    Math.round(Math.abs(parsed) * 10 ** digits) % 10 ** digits !== 0;
  return Number.isFinite(parsed)
    ? parsed.toLocaleString(undefined, {
        maximumFractionDigits: digits,
        minimumFractionDigits: hasFraction ? digits : 0,
      })
    : "—";
}

function money(value: unknown, currency: string, digits = 0) {
  const formatted = number(value, digits).replace(/,/g, ".");
  return withCurrency(formatted, currency);
}

export function compactMoney(value: unknown, currency: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || Math.abs(parsed) < 10_000) {
    return money(value, currency);
  }
  return withCurrency(`${number(parsed / 1_000, 1)}K`, currency);
}

function moneyOrDash(value: unknown, currency: string, digits = 0) {
  const parsed = Number(value);
  return value == null || !Number.isFinite(parsed) || parsed === 0
    ? "—"
    : money(parsed, currency, digits);
}

function channelScale(channel: TelegramChannel) {
  const value = Number(
    channel.preview?.audience?.subscribersCount ??
      channel.currentSubscribersCount ??
      0,
  );
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function sortChannelsByScale(channels: TelegramChannel[]) {
  return [...channels].sort(
    (left, right) =>
      channelScale(right) - channelScale(left) ||
      left.title.localeCompare(right.title),
  );
}

function isMeaningfulAmount(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && Math.abs(parsed) >= 0.01;
}

export function hasMeaningfulChannelEconomics(channel: TelegramChannel) {
  const economics = channel.preview?.financialSummary.assetEconomics;
  const prices = economics?.formatPricing;
  return Boolean(
    economics?.conversionUnavailable ||
    isMeaningfulAmount(channel.adBaseCpm) ||
    isMeaningfulAmount(economics?.invested) ||
    isMeaningfulAmount(economics?.purchasePrice) ||
    isMeaningfulAmount(economics?.adSpend) ||
    isMeaningfulAmount(economics?.revenue) ||
    isMeaningfulAmount(economics?.remainingToBreakEven) ||
    isMeaningfulAmount(economics?.estimatedAdPrice) ||
    isMeaningfulAmount(prices?.h24?.estimatedPrice) ||
    isMeaningfulAmount(prices?.h48?.estimatedPrice) ||
    isMeaningfulAmount(prices?.permanent?.estimatedPrice),
  );
}

export function ChannelEconomicsSummary({
  channel,
  currencySettings,
  compact = false,
}: {
  channel: TelegramChannel;
  currencySettings?: CurrencySettings | null;
  compact?: boolean;
}) {
  const tx = useUiText();
  const locale = useUiLocale();
  const hasEconomics = hasMeaningfulChannelEconomics(channel);
  const financialSummary = channel.preview?.financialSummary;
  const economics = channel.preview?.displayAssetEconomics ?? financialSummary?.assetEconomics;
  const displayBaseCpm = channel.preview?.displayAdBaseCpm;
  const audience = channel.preview?.audience;
  const i18n = useOptionalI18n();
  const currency =
    economics?.currency ||
    channel.adBaseCurrency ||
    currencySettings?.primaryCurrency ||
    "USD";
  const formatPricing = economics?.formatPricing;
  const { subscriber: regularCpa, active: activeCpa } = audienceUnitCosts({
    invested: economics?.invested,
    subscribers: audience?.subscribersCount ?? channel.currentSubscribersCount,
    pending: financialSummary?.totalPendingSubscribers,
    active: financialSummary?.activeSubscribersEstimate ?? audience?.activeSubscribersEstimate,
  });
  const booking = getChannelContentHorizonIndicator(
    channel.preview?.bookingSchedule,
    undefined,
    { tx, locale },
  );
  const draftTotal = channel.preview?.bookingSchedule?.draftTotal ?? 0;
  const aiPosting = channel.preview?.bookingSchedule?.aiPosting;
  const autopilotStatus = aiPosting?.autopilot === "ON"
    ? i18n?.t("channelResources.autopilotOn") ?? tx("Autopilot on")
    : aiPosting?.autopilot === "REVIEW"
      ? i18n?.t("channelResources.autopilotReview") ?? tx("Autopilot review mode")
      : i18n?.t("channelResources.autopilotOff") ?? tx("Autopilot off");
  const transports = aiPosting?.scheduledTransports;
  const transport = [
    transports?.BOT ? "Bot API" : null,
    transports?.MTPROTO ? "MTProto" : null,
    transports?.UNKNOWN ? i18n?.t("channelResources.unknownTransport") ?? tx("unknown") : null,
  ].filter(Boolean).join(" + ");
  const queueStatus = transport
    ? i18n?.t("channelResources.scheduledVia", { transport }) ?? tx("Content scheduled via {transport}", { transport })
    : i18n?.t("channelResources.emptyQueue") ?? tx("No content scheduled");


  const operationalStatus = (
    <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-neutral-400">
      <span
        className={`inline-flex items-center gap-1.5 ${booking.tone}`}
        title={tx("Content planned through")}
      >
        <CalendarCheck2 size={14} aria-label={tx("Content planned through")} />
        {booking.compactLabel}
      </span>
      <span className="inline-flex items-center gap-1.5" title={tx("Drafts")}>
        <FilePenLine size={14} className="text-sky-300" aria-label={tx("Drafts")} />
        <strong className="font-semibold text-white">{draftTotal}</strong>
      </span>
      {aiPosting ? (
        <>
          <span className="inline-flex items-center gap-1">
            {aiPosting.autopilot === "ON" ? <CircleCheck size={14} className="text-emerald-400" aria-hidden /> : null}
            {autopilotStatus}
          </span>
          <span>{queueStatus}</span>
          {aiPosting.autopilot === "ON" ? (
            <span>
              {aiPosting.newAutopilotPostsRequireBot
                ? i18n?.t("channelResources.botNewPosts") ?? tx("Bot API for new Autopilot posts")
                : i18n?.t("channelResources.mtprotoNewPosts") ?? tx("MTProto preferred for new Autopilot posts")}
            </span>
          ) : null}
        </>
      ) : null}

    </span>
  );

  return (
    <section className={compact ? "mt-1.5" : "mt-2"}>
      {!hasEconomics ? (
          <div className={`border-t border-neutral-800/80 text-xs ${compact ? "pt-1.5" : "pt-2"}`}>
          <div className="flex justify-end">{operationalStatus}</div>
          {channel.preview?.audienceTrend ? (
            <div className={compact ? "mt-1 flex" : "mt-2 flex"}>
              <ChannelAudienceTrendButton
                channelId={channel.id}
                channelTitle={channel.title}
                channelPhotoUrl={channel.photoUrl}
                trend={channel.preview.audienceTrend}
              />
            </div>
          ) : null}
        </div>
      ) : economics?.conversionUnavailable ? (
        <>
          <p className={`rounded-md border border-amber-900/70 bg-amber-950/20 text-xs text-amber-200 ${compact ? "mt-1.5 px-2 py-1.5" : "mt-3 px-2.5 py-2"}`}>
            {tx("Some revenue cannot be converted to {unit}; add the missing exchange rate.", { unit: currencyLabel(currency) })}
          </p>
          <div className={`${compact ? "mt-1" : "mt-2"} flex justify-end text-xs`}>
            {operationalStatus}
          </div>
          {channel.preview?.audienceTrend ? (
            <div className={`${compact ? "mt-1" : "mt-2"} flex text-xs`}>
              <ChannelAudienceTrendButton
                channelId={channel.id}
                channelTitle={channel.title}
                channelPhotoUrl={channel.photoUrl}
                trend={channel.preview.audienceTrend}
                paybackPercent={economics?.paybackPercent}
                estimatedAdsRemaining={economics?.estimatedAdsRemaining}
              />
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className={`grid min-w-0 ${compact ? "grid-cols-4 gap-x-1.5" : "grid-cols-2 gap-3 sm:flex sm:items-start sm:justify-between"}`}>
            <SpendMetric
              purchasePrice={economics?.purchasePrice}
              adSpend={economics?.adSpend}
              currency={currency}
              compact={compact}
            />
            <SubscriberCost
              label={tx("Sub")}
              value={moneyOrDash(regularCpa, currency, 1)}
              icon={<UserRound size={14} className="text-violet-300" />}
              compact={compact}
            />
            <SubscriberCost
              label={tx("Active")}
              value={moneyOrDash(activeCpa, currency, 1)}
              icon={<UserCheck size={14} className="text-emerald-300" />}
              compact={compact}
            />
            <Metric
              label={tx("Earned")}
              value={economics?.revenue == null ? "—" : compactMoney(economics.revenue, currency)}
              tone="text-emerald-300"
              compact={compact}
            />
          </div>
          <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs ${compact ? "mt-1.5" : "mt-3"}`}>
            {channel.adBaseCpm != null ? (
              <span className="text-neutral-500">
                {tx("CPM")}{" "}
                {displayBaseCpm ? <DisplayMoneyAmount compact={false} money={displayBaseCpm} /> : money(
                  channel.adBaseCpm,
                  channel.adBaseCurrency || currency,
                  2,
                )}
              </span>
            ) : (
              <span />
            )}
            {operationalStatus}
          </div>
          <div className={`grid grid-cols-3 gap-1.5 ${compact ? "mt-1.5" : "mt-2"}`}>
            <FormatPrice
              label="1/24"
              pricing={formatPricing?.h24}
              currency={formatPricing?.currency || currency}
            />
            <FormatPrice
              label="1/48"
              pricing={formatPricing?.h48}
              currency={formatPricing?.currency || currency}
            />
            <FormatPrice
              label={tx("No delete")}
              pricing={formatPricing?.permanent}
              currency={formatPricing?.currency || currency}
            />
          </div>
          {economics?.rateNote || formatPricing?.rateNote ? (
            <p className="mt-1 text-xs text-amber-300">
              {i18n?.t("ads.exchangeRateUnavailable") ?? tx("Exchange rate unavailable")}
            </p>
          ) : null}
          {channel.preview?.audienceTrend ? (
            <div className={`${compact ? "mt-1" : "mt-2"} flex text-xs`}>
              <ChannelAudienceTrendButton
                channelId={channel.id}
                channelTitle={channel.title}
                channelPhotoUrl={channel.photoUrl}
                trend={channel.preview.audienceTrend}
                paybackPercent={economics?.paybackPercent}
                estimatedAdsRemaining={economics?.estimatedAdsRemaining}
              />
            </div>
          ) : null}
          <ChannelPaybackStatus
            className={compact ? "mt-1" : "mt-2"}
            paybackPercent={economics?.paybackPercent}
            paybackMaximumFractionDigits={0}
            adsLeft={economics?.estimatedAdsRemaining}
            investmentRecovered={economics?.remainingToBreakEven === 0}
          />
        </>
      )}
    </section>
  );
}

function SubscriberCost({
  label,
  value,
  icon,
  compact = false,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className="min-w-0">
      <span className={`flex min-w-0 items-center text-neutral-500 ${compact ? "h-4 gap-1 text-[10px]" : "h-5 gap-1.5 text-xs"}`}>
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <p
        title={value}
        className={`flex min-w-0 items-center truncate font-semibold leading-none text-neutral-200 ${compact ? "h-5 text-xs tabular-nums" : "h-6 text-sm"}`}
      >
        {value}
      </p>
    </div>
  );
}

function positiveAmount(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** Money put into a channel: purchase price plus ad spend; missing or negative parts count as zero. */
export function channelSpend(purchasePrice: unknown, adSpend: unknown) {
  return positiveAmount(purchasePrice) + positiveAmount(adSpend);
}

function SpendMetric({
  purchasePrice,
  adSpend,
  currency,
  compact = false,
}: {
  purchasePrice?: number | null;
  adSpend?: number | null;
  currency: string;
  compact?: boolean;
}) {
  const tx = useUiText();
  const purchaseAmount = positiveAmount(purchasePrice);
  const adSpendAmount = positiveAmount(adSpend);
  const total = channelSpend(purchasePrice, adSpend);

  if (total === 0) {
    return <Metric label={<ExpenseLabel compact={compact} />} value="—" tone="text-rose-300" compact={compact} />;
  }

  return (
    <div className="min-w-0">
      <ExpenseLabel compact={compact} />
      <div className={`flex min-w-0 items-center ${compact ? "h-5" : "h-6"}`}>
        <Tooltip
          side="bottom"
          align="left"
          className="h-full min-w-0 w-fit items-center"
          content={
            <span className="grid min-w-44 gap-1.5">
              {purchaseAmount > 0 ? (
                <span className="flex items-center justify-between gap-4">
                  <span className="text-neutral-400">{tx("Bought for")}</span>
                  <span className="font-medium">
                    {money(purchaseAmount, currency)}
                  </span>
                </span>
              ) : null}
              {adSpendAmount > 0 ? (
                <span className="flex items-center justify-between gap-4">
                  <span className="text-neutral-400">{tx("Ad spend")}</span>
                  <span className="font-medium">
                    {money(adSpendAmount, currency)}
                  </span>
                </span>
              ) : null}
            </span>
          }
        >
          <button
            type="button"
            className={`flex h-full min-w-0 items-center truncate text-left font-semibold leading-none text-rose-300 ${compact ? "text-xs tabular-nums" : "text-sm"}`}
            aria-label={tx("Show spend breakdown")}
            title={money(total, currency)}
          >
            {compactMoney(total, currency)}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

function ExpenseLabel({ compact = false }: { compact?: boolean }) {
  const tx = useUiText();
  return (
    <span className={`flex items-center text-neutral-500 ${compact ? "h-4 text-[10px]" : "h-5 text-xs"}`}>
      {tx("Spend")}
    </span>
  );
}

export function FormatPrice({
  label,
  pricing,
  currency,
}: {
  label: string;
  pricing?: {
    expectedViews: number | null;
    estimatedPrice: number | null;
    postsSampleCount: number;
  };
  currency: string;
}) {
  const tx = useUiText();
  const requiredPosts = 3;
  const collectedPosts = Math.min(
    requiredPosts,
    Math.max(0, pricing?.postsSampleCount ?? 0),
  );
  const dataHint = tx("{collectedPosts}/{requiredPosts} mature posts with metrics for this placement window", { collectedPosts, requiredPosts });
  return (
    <div className="rounded-md border border-neutral-800/80 bg-neutral-950/55 px-2.5 py-2">
      <div className="space-y-1">
        <p className="text-xs font-medium text-neutral-300">{label}</p>
        <p className="text-xs font-semibold text-white">
          {moneyOrDash(pricing?.estimatedPrice, currency, 1)}
        </p>
      </div>
      <p
        className="mt-0.5 flex items-center gap-1 text-xs text-neutral-500"
        title={pricing?.expectedViews == null ? dataHint : undefined}
      >
        <Eye size={13} className="text-sky-300" aria-hidden="true" />
        {pricing?.expectedViews != null
          ? tx("{expectedViews} views", { expectedViews: number(pricing.expectedViews) })
          : tx("{collectedPosts}/{requiredPosts} mature posts", { collectedPosts, requiredPosts })}
      </p>
    </div>
  );
}

function Metric({
  label,
  value,
  tone = "text-white",
  compact = false,
}: {
  label: ReactNode;
  value: string;
  tone?: string;
  compact?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className={`flex items-center text-neutral-500 ${compact ? "h-4 text-[10px]" : "h-5 text-xs"}`}>{label}</p>
      <p
        title={value}
        className={`flex min-w-0 items-center truncate font-semibold leading-none ${tone} ${compact ? "h-5 text-xs tabular-nums" : "h-6 text-sm"}`}
      >
        {value}
      </p>
    </div>
  );
}
