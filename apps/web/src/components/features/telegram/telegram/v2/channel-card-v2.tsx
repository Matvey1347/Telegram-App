"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { TelegramChannel } from "@/lib/api";
import { getChannelContentHorizonIndicator } from "../channel-booking-indicator";
import { ChannelCatalogMenu } from "../channel-catalog-menu";
import {
  ChannelEconomicsSummary,
  channelSpend,
  compactMoney,
  FormatPrice,
  hasMeaningfulChannelEconomics,
} from "../channel-economics-summary";
import { ChannelPreview } from "../channel-preview";
import { ChannelStatusBadges } from "../channel-system-bot-access-modal";
import { ChannelTrafficAttributionSummary } from "../channel-traffic-attribution-summary";
import { ExternalChannelAdAnalysis } from "../external-channel-ad-analysis";
import type { TelegramChannelCatalogCardProps } from "../telegram-channel-catalog-card";

type Economics = NonNullable<TelegramChannel["preview"]>["displayAssetEconomics"];

function PaybackBar({ economics, currency }: { economics: Economics; currency: string }) {
  const percent = economics?.paybackPercent;
  const spent = channelSpend(economics?.purchasePrice, economics?.adSpend);
  const adsLeft = economics?.estimatedAdsRemaining;
  const recovered = economics?.remainingToBreakEven === 0;
  const rounded = percent == null ? null : Math.round(percent);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-neutral-500">Payback</span>
        <strong className="text-lg tabular-nums text-white">
          {rounded == null ? "No data" : `${rounded.toLocaleString()}%`}
        </strong>
      </div>
      <div
        role="meter"
        aria-label="Payback"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, Math.max(0, rounded ?? 0))}
        className="my-1.5 h-1.5 overflow-hidden rounded-full bg-neutral-800"
      >
        <div
          className={`h-full rounded-full ${recovered || (rounded ?? 0) >= 100 ? "bg-blue-500" : "bg-amber-400"}`}
          style={{ width: `${Math.min(100, Math.max(0, rounded ?? 0))}%` }}
        />
      </div>
      <p className="text-[13px] text-neutral-500">
        Earned {economics?.revenue == null ? "—" : compactMoney(economics.revenue, currency)}
        {spent > 0 ? ` of ${compactMoney(spent, currency)}` : ""}
        {recovered ? " · Investment recovered" : adsLeft ? ` · ${adsLeft.toLocaleString()} ads left` : ""}
      </p>
    </div>
  );
}

export function ChannelCardV2({
  channel,
  currencySettings,
  onCreateAnalysis,
  onEditAnalysis,
  onDeleteAnalysis,
  ...actions
}: TelegramChannelCatalogCardProps) {
  const [details, setDetails] = useState(false);
  const isOwned = Boolean(channel.adminLinks?.length);
  const economics =
    channel.preview?.displayAssetEconomics ?? channel.preview?.financialSummary?.assetEconomics;
  const currency =
    economics?.currency || channel.adBaseCurrency || currencySettings?.primaryCurrency || "USD";
  const pricing = economics?.formatPricing;
  const schedule = channel.preview?.bookingSchedule;
  const horizon = getChannelContentHorizonIndicator(schedule);
  const autopilot = schedule?.aiPosting?.autopilot;
  const stats = channel.sourceHealth?.syncIncludeChannelStats;

  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-[18px] border border-neutral-800 bg-neutral-900 p-3.5 text-sm text-neutral-300">
      <ChannelPreview
        channel={channel}
        status={
          isOwned || (stats?.isStale && stats.autoSyncEnabled) ? (
            <ChannelStatusBadges
              connection={channel.preview?.systemBotConnection}
              archived={Boolean(channel.archivedAt)}
              statsHealth={stats}
              showBot={isOwned}
            />
          ) : undefined
        }
        rightAction={
          <ChannelCatalogMenu channel={channel} currencySettings={currencySettings} {...actions} />
        }
        compact
        className="!mb-0 !border-0 !bg-transparent !p-0"
      />
      {economics?.conversionUnavailable ? (
        <p className="rounded-xl bg-amber-950 px-3 py-2 text-[13px] text-amber-200">
          Some revenue cannot be converted to {currency}; add the missing exchange rate.
        </p>
      ) : hasMeaningfulChannelEconomics(channel) ? (
        <>
          <PaybackBar economics={economics} currency={currency} />
          <div className="grid grid-cols-3 gap-1.5">
            {([["1/24", pricing?.h24], ["2/48", pricing?.h48], ["No delete", pricing?.permanent]] as const).map(
              ([label, price]) => (
                <FormatPrice key={label} label={label} pricing={price} currency={pricing?.currency || currency} />
              ),
            )}
          </div>
          {economics?.rateNote || pricing?.rateNote ? (
            <p className="text-[13px] text-amber-300">Exchange rate unavailable</p>
          ) : null}
        </>
      ) : null}
      {!isOwned ? (
        <ExternalChannelAdAnalysis
          channel={channel}
          onCreate={onCreateAnalysis ? () => onCreateAnalysis(channel) : undefined}
          onEdit={onEditAnalysis ? (analysis) => onEditAnalysis(channel, analysis) : undefined}
          onDelete={onDeleteAnalysis ? (analysis) => onDeleteAnalysis(channel, analysis) : undefined}
        />
      ) : null}
      <div className="mt-auto flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px]">
        <span className={horizon.tone}>{horizon.label}</span>
        {autopilot ? (
          <span className="text-neutral-500">
            Autopilot {autopilot === "ON" ? "on" : autopilot === "REVIEW" ? "review" : "off"}
          </span>
        ) : null}
      </div>
      <div className="flex items-center justify-between border-t border-neutral-800">
        <button
          type="button"
          aria-expanded={details}
          onClick={() => setDetails((open) => !open)}
          className="inline-flex min-h-11 items-center gap-1.5 text-neutral-400 hover:text-white"
        >
          Details
          <ChevronDown size={16} aria-hidden className={details ? "rotate-180" : ""} />
        </button>
        {isOwned ? (
          <Link
            href={`/telegram/channels/${channel.id}`}
            className="inline-flex min-h-11 items-center font-medium text-blue-400"
          >
            Open channel
          </Link>
        ) : null}
      </div>
      {details ? (
        <div>
          <ChannelEconomicsSummary channel={channel} currencySettings={currencySettings} compact />
          <ChannelTrafficAttributionSummary channel={channel} compact />
        </div>
      ) : null}
    </article>
  );
}

export function ChannelsSummaryV2({ channels }: { channels: TelegramChannel[] }) {
  if (!channels.length) return null;
  const subscribers = channels.reduce(
    (sum, item) => sum + (Number(item.currentSubscribersCount) || 0),
    0,
  );
  return (
    <p className="mb-3 text-[17px] font-[640] text-white">
      {subscribers.toLocaleString("en-US").replace(/,/g, " ")} subscribers · {channels.length}{" "}
      {channels.length === 1 ? "channel" : "channels"}
    </p>
  );
}
