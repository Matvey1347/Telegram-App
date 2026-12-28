"use client";

import { withCurrency } from "@/lib/features/finance/currency-label";
import Link from "@/components/navigation/link";
import {
  Eye,
  Megaphone,
  Pencil,
  Percent,
  Smile,
  Trash2,
  UserCheck,
  UserPlus,
  UserRound,
  Users,
} from "lucide-react";
import type {
  CurrencySettings,
  ExchangeRate,
  TelegramChannelNetwork,
  TelegramChannelNetworkMember,
} from "@/lib/api";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { IconPicker } from "@/components/icons/icon-picker";
import { Tooltip } from "@/components/ui/primitives";
import { formatDisplayMoney, toDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { TelegramChannelAvatarList } from "./telegram-channel-avatar-list";
import {
  TelegramCardActionsMenu,
  TelegramCardMenuAction,
} from "./telegram-card-actions-menu";
import {
  NetworkDynamicsSummary,
  NetworkTrafficAttributionSummary,
} from "./telegram-network-insights";
import { useUiText } from "@/i18n/ui-text";

function number(value: unknown, decimals = 0) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed)
    ? parsed.toLocaleString(undefined, {
        maximumFractionDigits: decimals,
        minimumFractionDigits: decimals,
      })
    : "—";
}

function percent(value: unknown) {
  return value == null ? "—" : `${number(value, 1)}%`;
}

function makeMoneyFormatters(rates: ExchangeRate[] | undefined) {
  const money = (
    amount: number | null | undefined,
    currency: string | null | undefined,
    settings?: CurrencySettings | null,
  ) =>
    amount == null
      ? "—"
      : formatDisplayMoney(
          amount,
          currency || settings?.primaryCurrency,
          rates,
          settings?.currencyDisplayMode,
          { compact: true },
        );
  const compactMoney = (
    amount: number | null | undefined,
    currency: string | null | undefined,
    settings?: CurrencySettings | null,
  ) => {
    if (amount == null || Math.abs(amount) < 10_000) {
      return money(amount, currency, settings);
    }
    const shown = toDisplayMoney(amount, currency || settings?.primaryCurrency, rates);
    return withCurrency(`${number(shown.amount / 1_000, 1)}K`, shown.currency);
  };
  return { money, compactMoney };
}

function positiveAmount(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function Metric({
  icon,
  label,
  value,
  tone = "text-white",
  compact = false,
}: {
  icon?: React.ReactNode;
  label: string;
  value: React.ReactNode;
  tone?: string;
  compact?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className={`flex items-center gap-1 text-neutral-500 ${compact ? "h-4 text-[10px]" : "h-5 text-xs"}`}>
        {icon}
        <span className="truncate">{label}</span>
      </p>
      <div
        title={typeof value === "string" ? value : undefined}
        className={`flex min-w-0 items-center truncate font-semibold tabular-nums ${tone} ${compact ? "h-5 text-xs" : "h-6"}`}
      >
        {value}
      </div>
    </div>
  );
}

function NetworkChannels({
  channels,
}: {
  channels: TelegramChannelNetworkMember[];
}) {
  const tx = useUiText();
  if (!channels.length) {
    return <span className="text-xs text-neutral-500">{tx("No channels")}</span>;
  }
  return (
    <TelegramChannelAvatarList
      channels={channels}
      ariaLabel={tx("Show {count} network channels", { count: channels.length })}
      getHref={(channel) => `/telegram/channels/${channel.id}`}
    />
  );
}

function FormatPrice({
  label,
  pricing,
  currency,
  settings,
}: {
  label: string;
  pricing?: { expectedViews: number | null; estimatedPrice: number | null };
  currency?: string | null;
  settings?: CurrencySettings | null;
}) {
  const tx = useUiText();
  const { money } = makeMoneyFormatters(useFinanceDisplay().rates);
  return (
    <div className="min-w-0 rounded-md border border-neutral-800/80 bg-neutral-950/55 px-2 py-1.5">
      <p className="text-[11px] font-medium text-neutral-300">{label}</p>
      <p className="mt-0.5 truncate text-xs font-semibold tabular-nums text-white" title={money(pricing?.estimatedPrice, currency, settings)}>
        {money(pricing?.estimatedPrice, currency, settings)}
      </p>
      <p className="mt-0.5 flex min-w-0 items-center gap-1 truncate text-[11px] text-neutral-500">
        <Eye size={12} className="shrink-0 text-sky-300" aria-hidden="true" />
        {pricing?.expectedViews != null
          ? tx("{expectedViews} views", { expectedViews: number(pricing.expectedViews) })
          : tx("Not enough data")}
      </p>
    </div>
  );
}

export function TelegramNetworkCard({
  network,
  moneySettings,
  iconPickerKey,
  iconUpdating,
  onIconChange,
  onEdit,
  onDelete,
}: {
  network: TelegramChannelNetwork;
  moneySettings?: CurrencySettings | null;
  iconPickerKey: string;
  iconUpdating: boolean;
  onIconChange: (iconId: string | null) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const { money, compactMoney } = makeMoneyFormatters(useFinanceDisplay().rates);
  const summary = network.summary;
  const economics = summary.assetEconomics;
  const economicsCurrency = economics?.currency || summary.currency;
  const pricing = economics?.formatPricing;
  const invested = positiveAmount(economics?.invested);
  const subscriberBase =
    positiveAmount(summary.totalSubscribers) +
    positiveAmount(summary.totalPendingSubscribers);
  const activeSubscribers = positiveAmount(summary.activeSubscribersEstimate);
  const pendingJoinRequests = summary.pendingJoinRequestsCount;
  const subscriberCost =
    invested > 0 && subscriberBase > 0 ? invested / subscriberBase : null;
  const activeCost =
    invested > 0 && activeSubscribers > 0 ? invested / activeSubscribers : null;

  return (
    <article className="rounded-xl border border-neutral-800/80 bg-neutral-900/55 p-3 text-sm text-neutral-300">
      <div className="flex items-start gap-2">
        {network.isSystem ? (
          <IconAvatar
            icon={network.iconPresentation}
            label={network.name}
            size="sm"
            bordered={false}
            className="!rounded-full !bg-transparent"
          />
        ) : (
          <IconPicker
            key={iconPickerKey}
            compact
            allowImages={false}
            disabled={iconUpdating}
            iconId={network.iconId}
            icon={network.iconPresentation}
            onChange={onIconChange}
            buttonLabel={tx("Choose network emoji")}
            ariaLabel={tx("Choose emoji for {name}", { name: network.name })}
            className="shrink-0"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              title={network.name}
              href={`/telegram-channel-networks/${network.id}`}
              className="min-w-0 truncate text-sm font-semibold leading-tight text-white hover:text-blue-300"
            >
              {network.name}
            </Link>
            {network.isDefaultForVp ? <span title={tx("Default for mutual promotions")} aria-label={tx("Default for mutual promotions")} className="shrink-0 rounded-lg bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-300">{tx("MP")}</span> : null}
            {network.isDefaultForLeads ? <span title={tx("Default for lead deals")} aria-label={tx("Default for lead deals")} className="shrink-0 rounded-lg bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-300">{i18n?.locale === "ru" ? "Залив" : "Leads"}</span> : null}
            {network.isSystem ? (
              <span className="shrink-0 rounded border border-sky-700/80 bg-sky-950/40 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-sky-300">
                {tx("System")}
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex flex-wrap items-start gap-1 text-xs text-neutral-400">
            <span className="grid grid-cols-[max-content_14px] items-center gap-x-1.5 gap-y-1">
              <span>{number(summary.totalSubscribers)}</span>
              <Users
                size={14}
                className="text-violet-300"
                aria-label={tx("Audience")}
              />
              <strong className="justify-self-end font-semibold text-white">
                {pendingJoinRequests == null
                  ? i18n?.t("common.noData") ?? tx("No data")
                  : number(pendingJoinRequests)}
              </strong>
              <UserPlus
                size={14}
                className="text-amber-300"
                aria-label={tx("Pending join requests")}
              />
            </span>
            <span className="text-neutral-600">/</span>
            <Eye size={14} className="text-sky-300" aria-hidden="true" />
            <span>{percent(summary.viewRate)}</span>
            <span className="text-neutral-600">/</span>
            <Smile
              size={14}
              className="text-amber-300"
              aria-label={tx("Reaction rate")}
            />
            <span>{percent(summary.reactionRate)}</span>
          </div>
        </div>
        {network.canEdit || network.canDelete ? (
          <TelegramCardActionsMenu label={tx("Actions for {name}", { name: network.name })}>
            {network.canEdit ? (
              <TelegramCardMenuAction
                label={
                  network.isSystem
                    ? tx("Configure included channels")
                    : tx("Edit network")
                }
                icon={<Pencil size={17} />}
                onClick={onEdit}
              />
            ) : null}
            {network.canDelete ? (
              <TelegramCardMenuAction
                danger
                label={tx("Delete network")}
                icon={<Trash2 size={17} />}
                onClick={onDelete}
              />
            ) : null}
          </TelegramCardActionsMenu>
        ) : null}
      </div>

      <div className="mt-3 grid grid-cols-4 gap-x-1.5">
        <Metric
          label={tx("Spend")}
          value={
            <Tooltip
              side="bottom"
              align="left"
              content={
                <span className="grid min-w-44 gap-1.5">
                  {positiveAmount(economics?.purchasePrice) > 0 ? (
                    <span className="flex justify-between gap-4"><span className="text-neutral-400">{tx("Bought for")}</span><span>{money(economics?.purchasePrice, economicsCurrency, moneySettings)}</span></span>
                  ) : null}
                  {positiveAmount(economics?.adSpend) > 0 ? (
                    <span className="flex justify-between gap-4"><span className="text-neutral-400">{tx("Ad spend")}</span><span>{money(economics?.adSpend, economicsCurrency, moneySettings)}</span></span>
                  ) : null}
                </span>
              }
            >
              <button type="button" className="truncate text-left" aria-label={tx("Show spend breakdown")} title={money(economics?.invested, economicsCurrency, moneySettings)}>
                {compactMoney(economics?.invested, economicsCurrency, moneySettings)}
              </button>
            </Tooltip>
          }
          tone="text-rose-300"
          compact
        />
        <Metric
          icon={
            <UserRound
              size={14}
              className="text-violet-300"
              aria-hidden="true"
            />
          }
          label={tx("Sub")}
          value={money(subscriberCost, economicsCurrency, moneySettings)}
          compact
        />
        <Metric
          icon={
            <UserCheck
              size={14}
              className="text-emerald-300"
              aria-hidden="true"
            />
          }
          label={tx("Active")}
          value={money(activeCost, economicsCurrency, moneySettings)}
          compact
        />
        <Metric
          label={tx("Earned")}
          value={compactMoney(economics?.revenue, economicsCurrency, moneySettings)}
          tone="text-emerald-300"
          compact
        />
      </div>

      {pricing ? (
        <>
          <p className="mt-1.5 text-xs text-neutral-500">
            {tx("CPM")} {money(pricing.cpm, pricing.currency, moneySettings)}
          </p>
          <div className="mt-1.5 grid grid-cols-3 gap-1.5">
            <FormatPrice
              label="1/24"
              pricing={pricing.h24}
              currency={pricing.currency}
              settings={moneySettings}
            />
            <FormatPrice
              label="1/48"
              pricing={pricing.h48}
              currency={pricing.currency}
              settings={moneySettings}
            />
            <FormatPrice
              label={tx("No delete")}
              pricing={pricing.permanent}
              currency={pricing.currency}
              settings={moneySettings}
            />
          </div>
        </>
      ) : null}

      {economics?.rateNote || pricing?.rateNote ? (
        <p className="mt-1.5 text-xs text-amber-300">{economics?.rateNote || pricing?.rateNote}</p>
      ) : null}

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-2">
          <Percent size={14} className="text-teal-300" aria-hidden="true" />
          <span className="text-neutral-500">{tx("Payback")}</span>
          <strong className="font-semibold text-white">
            {percent(economics?.paybackPercent)}
          </strong>
        </span>
        {economics?.estimatedAdsRemaining != null ? (
          <span className="inline-flex items-center gap-1.5 text-neutral-400">
            <Megaphone
              size={14}
              className="text-amber-300"
              aria-hidden="true"
            />
            <strong className="font-semibold text-white">
              {number(economics.estimatedAdsRemaining)}
            </strong>{" "}
            {tx("ads to break even")}
          </span>
        ) : null}
      </div>

      <NetworkDynamicsSummary
        networkId={network.id}
        networkName={network.name}
        trend={summary.audienceTrend}
        fallbackPaybackPercent={economics?.paybackPercent}
        fallbackAdsLeft={economics?.estimatedAdsRemaining}
      />
      <NetworkTrafficAttributionSummary
        networkId={network.id}
        networkName={network.name}
        traffic={summary.trafficAttribution}
        trend={summary.audienceTrend}
        currencySettings={moneySettings}
      />

      <div className="mt-2 border-t border-neutral-800 pt-2">
        <NetworkChannels channels={network.channels} />
      </div>
    </article>
  );
}
