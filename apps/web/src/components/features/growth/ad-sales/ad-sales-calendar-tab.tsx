"use client";

import { formatDateWithWeekday } from "@/lib/date-format";

import { useMemo } from "react";
import { Plus } from "lucide-react";
import type { TelegramAdAvailabilitySlot } from "@telegram-system/shared";
import { CalendarSlotCard, isUnspecifiedLeadsAmount } from "@/components/features/growth/ad-sales/calendar-slot-card";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import type { CurrencySettings, ExchangeRate, TelegramChannel } from "@/lib/api";
import {
  buildAdCalendarSlots,
  channelLocalDateKey,
  toNumber,
} from "@/lib/features/growth/telegram-ad-sales";
import { formatDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";
import { DIRECT_SALE_NAME } from "./ad-sale-client-name";

const adSalesPanelClass =
  "rounded-[22px] border border-neutral-800 bg-[#171717]";
type CalendarAmount = { amount: number; currency: string; rateUnavailable?: boolean };
function dateKey(value: Date) {
  return channelLocalDateKey(value);
}

export function calendarAdvertiserAvatarUrl(
  photoUrl: string | null | undefined,
  telegramUsername: string | null | undefined,
) {
  if (photoUrl) return photoUrl;
  const username = telegramUsername?.trim().replace(/^@+/, "");
  return username ? `https://t.me/i/userpic/320/${username}.jpg` : null;
}

export function formatCalendarTransactionMoney(
  amount: number,
  currency: string,
  settings?: CurrencySettings,
  rates?: ExchangeRate[],
) {
  return formatDisplayMoney(amount, currency, rates, settings?.currencyDisplayMode ?? "code");
}

export function calendarDealAmount(
  placement:
    | {
        agreedPrice?: string | null;
        currency?: string | null;
        saleReceivedAmount?: string | null;
        saleReceivedCurrency?: string | null;
        saleAgreedAmount?: string | null;
        settlementCurrency?: string | null;
      }
    | null
    | undefined,
  fallbackCurrency: string,
) {
  return {
    amount: toNumber(
      placement?.saleReceivedAmount ??
        placement?.saleAgreedAmount ??
        placement?.agreedPrice,
    ),
    currency:
      placement?.saleReceivedCurrency ??
      placement?.settlementCurrency ??
      placement?.currency ??
      fallbackCurrency,
  };
}

export function calendarSaleAmounts(
  slots: Array<
    Pick<TelegramAdAvailabilitySlot, "currency" | "existingPlacement">
  >,
) {
  const totals = new Map<string, { amount: number; currency: string }>();
  const placementIdsBySale = new Map<string, Set<string>>();
  for (const slot of slots) {
    const placement = slot.existingPlacement;
    if (!placement) continue;
    const currency =
      placement.saleReceivedCurrency ??
      placement.settlementCurrency ??
      placement.currency ??
      slot.currency;
    if (placement.saleReceivedAmount != null) {
      totals.set(placement.saleId, {
        amount: toNumber(placement.saleReceivedAmount),
        currency,
      });
      continue;
    }
    if (placement.saleAgreedAmount != null) {
      totals.set(placement.saleId, {
        amount: toNumber(placement.saleAgreedAmount),
        currency,
      });
      continue;
    }
    const seenPlacementIds =
      placementIdsBySale.get(placement.saleId) ?? new Set();
    if (seenPlacementIds.has(placement.id)) continue;
    seenPlacementIds.add(placement.id);
    placementIdsBySale.set(placement.saleId, seenPlacementIds);
    const current = totals.get(placement.saleId);
    totals.set(placement.saleId, {
      amount: (current?.amount ?? 0) + toNumber(placement.agreedPrice),
      currency: current?.currency ?? currency,
    });
  }
  return totals;
}

export function groupCalendarSoldSlotsBySale<
  T extends {
    slot: { existingPlacement?: { saleId: string } | null };
  },
>(entries: T[]) {
  const grouped = new Map<string, T[]>();
  for (const entry of entries) {
    const saleId = entry.slot.existingPlacement?.saleId;
    if (!saleId) continue;
    grouped.set(saleId, [...(grouped.get(saleId) ?? []), entry]);
  }
  return Array.from(grouped, ([saleId, saleEntries]) => ({
    saleId,
    entries: saleEntries,
  }));
}

export function CalendarTab(props: {
  loadingChannelIds: string[];
  failedChannelIds: string[];
  calendarRangeMode: "week" | "month" | "threeMonths";
  calendarCursor: Date;
  calendarFrom: Date;
  calendarTo: Date;
  calendarDays: Date[];
  channels: TelegramChannel[];
  selectedChannelIds: string[];
  filteredSlots: ReturnType<typeof buildAdCalendarSlots>;
  daySummaries: Array<{
    channelId: string;
    date: string;
    timezone: string;
    organicPostsCountForDay: number;
    adsCountForDay: number;
  }>;
  settings?: CurrencySettings;
  workspaceTimezone: string;
  /** Left out for a member who may not start a sale. */
  onCreateFromSlot?: (slot: TelegramAdAvailabilitySlot) => void;
  onOpenSale: (saleId: string) => void;
}) {
  const tx = useUiText();
  const { filteredSlots, onCreateFromSlot } = props;
  const loadingChannelIds = useMemo(
    () => new Set(props.loadingChannelIds),
    [props.loadingChannelIds],
  );
  const failedChannelIds = useMemo(
    () => new Set(props.failedChannelIds),
    [props.failedChannelIds],
  );
  const slotsByChannelDay = useMemo(() => {
    const grouped = new Map<string, typeof filteredSlots>();
    for (const slot of filteredSlots) {
      const key = `${slot.channelId}:${slot.date}`;
      const current = grouped.get(key) ?? [];
      current.push(slot);
      grouped.set(key, current);
    }
    return grouped;
  }, [filteredSlots]);
  const saleAmountsById = useMemo(
    () => calendarSaleAmounts(filteredSlots),
    [filteredSlots],
  );
  const i18n = useOptionalI18n();
  const rateNote = i18n?.t("ads.exchangeRateUnavailable") ?? tx("Exchange rate unavailable");
  const displayRates = useFinanceDisplay().rates;
  const amountLabel = ({ amount, currency, rateUnavailable }: CalendarAmount) => {
    const formatted = formatCalendarTransactionMoney(amount, currency, props.settings, displayRates);
    return rateUnavailable ? `${formatted} · ${rateNote}` : formatted;
  };

  const daySummariesByChannelDay = useMemo(() => {
    const grouped = new Map<
      string,
      {
        channelId: string;
        date: string;
        timezone: string;
        organicPostsCountForDay: number;
        adsCountForDay: number;
      }
    >();
    for (const summary of props.daySummaries) {
      grouped.set(`${summary.channelId}:${summary.date}`, summary);
    }
    return grouped;
  }, [props.daySummaries]);

  const visibleChannels = useMemo(
    () =>
      props.channels.filter((channel) =>
        props.selectedChannelIds.length
          ? props.selectedChannelIds.includes(channel.id)
          : true,
      ),
    [props.channels, props.selectedChannelIds],
  );
  const todayKey = channelLocalDateKey(new Date());
  const renderSlot = (
    slot: ReturnType<typeof buildAdCalendarSlots>[number],
  ) => {
    const placement = slot.existingPlacement;
    return (
      <CalendarSlotCard
        key={slot.id}
        slot={slot}
        advertiserName={placement?.advertiserName}
        saleTitle={placement?.title}
        paymentStatus={placement?.paymentStatus || "UNPAID"}
        financeSkipped={placement?.financeSkipped}
        agreedPrice={placement?.agreedPrice}
        agreedCurrency={placement?.currency}
        onClick={
          slot.existingPlacement?.saleId
            ? () => props.onOpenSale(slot.existingPlacement!.saleId)
            : onCreateFromSlot && (slot.state === "AVAILABLE" ||
                (slot.state === "PAST" && !slot.existingPlacement))
              ? () => onCreateFromSlot(slot)
              : undefined
        }
      />
    );
  };
  const placementDetailsForSlot = (
    slot: ReturnType<typeof buildAdCalendarSlots>[number],
  ) => {
    const placement = slot.existingPlacement;
    return {
      placement,
      price: toNumber(placement?.agreedPrice),
      currency: placement?.currency || slot.currency,
    };
  };
  const saleDetails = (slots: ReturnType<typeof buildAdCalendarSlots>): CalendarAmount[] => {
    const placement = slots[0]?.existingPlacement;
    if (placement?.displaySaleReceived) {
      return placement.displaySaleReceived.map((money) => ({ ...money, amount: toNumber(money.amount) }));
    }
    const total = placement ? saleAmountsById.get(placement.saleId) : undefined;
    return [total ?? calendarDealAmount(placement, slots[0]?.currency ?? "")];
  };
  const summarizeRevenue = (slots: ReturnType<typeof buildAdCalendarSlots>) => {
    const totals = new Map<string, CalendarAmount>();
    const countedSales = new Set<string>();
    for (const slot of slots) {
      const details = placementDetailsForSlot(slot);
      if (!details.placement) continue;
      if (details.placement.financeSkipped || isUnspecifiedLeadsAmount(details.placement)) continue;
      const saleId = details.placement.saleId;
      if (countedSales.has(saleId)) continue;
      countedSales.add(saleId);
      for (const { amount, currency, rateUnavailable } of saleDetails([slot])) {
        const total = totals.get(currency);
        totals.set(currency, {
          currency, amount: (total?.amount ?? 0) + amount,
          rateUnavailable: total?.rateUnavailable || rateUnavailable,
        });
      }
    }
    return Array.from(totals.values(), (money) => ({ currency: money.currency, label: amountLabel(money) }));
  };
  const createManualSlot = (
    channel: TelegramChannel,
    day: Date,
  ): TelegramAdAvailabilitySlot => {
    const date = dateKey(day);
    return {
      channelId: channel.id,
      date,
      inventoryOpportunityKey: null,
      scheduledAt: `${date}T12:00:00.000Z`,
      timezone: props.workspaceTimezone,
      source: "manual",
      state: "AVAILABLE",
      blockingReason: null,
      nextOrganicPostAt: null,
      productId: null,
      expectedViews: channel.ownViewsPerPost ?? 0,
      recommendedPrice: "0",
      minimumPrice: "0",
      currency: props.settings?.primaryCurrency ?? "USD",
      existingPlacement: null,
      organicPostsCountForDay: 0,
      adsCountForDay: 0,
    };
  };
  return (
    <div className="space-y-5">
      {props.calendarRangeMode !== "week" ? (
        <div className={adSalesPanelClass}>
          <div className="overflow-x-auto rounded-xl border border-slate-800/80">
            <div className="min-w-[700px]">
              <div className="grid grid-cols-7 border-b border-slate-800/80 bg-[#09111e]">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
                  (label) => (
                    <div
                      key={label}
                      className="border-r border-slate-800/80 px-3 py-2 text-center text-xs font-medium text-neutral-400 last:border-r-0"
                    >
                      {tx(label)}
                    </div>
                  ),
                )}
              </div>
              <div className="grid grid-cols-7">
                {props.calendarDays.map((day) => {
                  const dayDateKey = dateKey(day);
                  const outsideMonth =
                    day < props.calendarFrom || day > props.calendarTo;
                  const daySlots = visibleChannels.flatMap((channel) =>
                    (
                      slotsByChannelDay.get(`${channel.id}:${dayDateKey}`) ?? []
                    ).map((slot) => ({
                      channel,
                      slot,
                    })),
                  );
                  const soldSlots = daySlots.filter(({ slot }) =>
                    Boolean(slot.existingPlacement),
                  );
                  const soldDeals = groupCalendarSoldSlotsBySale(soldSlots);
                  const addSlotChannel = visibleChannels[0] ?? null;
                  const revenue = summarizeRevenue(
                    soldSlots.map(({ slot }) => slot),
                  );
                  return (
                    <div
                      key={day.toISOString()}
                      className={`group/day relative min-h-[72px] border-b border-r border-slate-900/70 p-1.5 ${outsideMonth ? "bg-black/20" : "bg-[#111111]"}`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="text-sm font-semibold text-white">
                              {day.getDate()}
                            </span>
                            {dayDateKey === todayKey ? (
                              <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                                {tx("Today")}
                              </span>
                            ) : null}
                          </div>
                          {revenue.length ? (
                            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[10px] font-semibold leading-tight text-emerald-300">
                              {revenue.map((item) => (
                                <span
                                  key={item.currency}
                                  className="whitespace-nowrap"
                                >
                                  {item.label}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                        {addSlotChannel && onCreateFromSlot ? (
                          <button
                            type="button"
                            onClick={() =>
                              onCreateFromSlot(
                                createManualSlot(addSlotChannel, day),
                              )
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-700/70 bg-emerald-950/80 px-2 py-1 text-[10px] font-semibold text-emerald-100 opacity-0 shadow-sm transition hover:border-emerald-500 focus-visible:opacity-100 group-hover/day:opacity-100"
                          >
                            <Plus size={11} aria-hidden="true" />
                            {tx("Add slot")}
                          </button>
                        ) : null}
                      </div>
                      <div className="space-y-1">
                        {soldDeals.slice(0, 3).map((deal) => {
                          const firstEntry = deal.entries[0];
                          const details = placementDetailsForSlot(
                            firstEntry.slot,
                          );
                          const isFree = Boolean(
                            details.placement?.financeSkipped,
                          );
                          const dealRevenue = isUnspecifiedLeadsAmount(details.placement) && !isFree
                            ? i18n?.t("dealCard.noSum") ?? "Amount not specified"
                            : isFree
                            ? details.placement?.dealKind === "LEADS" ? i18n?.t("adSale.leads") ?? tx("Leads") : tx("Free")
                            : saleDetails(deal.entries.map(({ slot }) => slot))
                            .filter(({ currency }) => currency).map(amountLabel).join(" · ");
                          const dealLabel =
                            (details.placement?.advertiserName === DIRECT_SALE_NAME ? "" : details.placement?.advertiserName) ||
                            details.placement?.title ||
                            tx(DIRECT_SALE_NAME);
                          return (
                            <button
                              key={deal.saleId}
                              type="button"
                              onClick={() => props.onOpenSale(deal.saleId)}
                              title={tx("{deal} · placements: {count} · {revenue}", { deal: dealLabel, count: deal.entries.length, revenue: dealRevenue })}
                              className="flex w-full items-center gap-1.5 rounded-md border border-sky-800/70 bg-sky-950/20 px-1.5 py-1 text-left text-[10px] font-medium text-sky-100 transition hover:border-sky-500"
                            >
                              {details.placement
                                ?.advertiserAvatarPresentation ? (
                                <IconAvatar
                                  icon={
                                    details.placement
                                      .advertiserAvatarPresentation
                                  }
                                  label={dealLabel}
                                  size="xs"
                                />
                              ) : (
                                <TelegramEntityAvatar
                                  imageUrl={calendarAdvertiserAvatarUrl(
                                    details.placement?.advertiserPhotoUrl,
                                    details.placement?.advertiserTelegram,
                                  )}
                                  kind="person"
                                  alt={dealLabel}
                                  size="xs"
                                />
                              )}
                              <span className="min-w-0 flex-1 truncate max-md:hidden">
                                {dealLabel}
                                {deal.entries.length > 1
                                  ? ` · ${deal.entries.length}`
                                  : ""}
                              </span>
                              <span className="ml-auto shrink-0 whitespace-nowrap text-[9px] opacity-80">
                                {dealRevenue}
                              </span>
                            </button>
                          );
                        })}
                        {soldDeals.length > 3 ? (
                          <button
                            type="button"
                            onClick={() =>
                              props.onOpenSale(soldDeals[3].saleId)
                            }
                            className="w-full rounded-md border border-neutral-800 bg-neutral-950/70 px-2 py-1 text-left text-[10px] font-medium text-neutral-300 transition hover:border-neutral-600"
                          >
                            {tx(soldDeals.length === 4 ? "+{count} more deal" : "+{count} more deals", { count: soldDeals.length - 3 })}
                          </button>
                        ) : null}
                        {props.loadingChannelIds.length ? (
                          <Skeleton className="h-6 w-full" />
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {props.calendarRangeMode === "week" ? (
        <div className={adSalesPanelClass}>
          <div className="overflow-x-auto">
            <div className="min-w-max">
              <div
                className="sticky top-0 z-10 border-b border-slate-800/80 bg-[#09111e]/95 backdrop-blur"
                style={{
                  display: "grid",
                  gridTemplateColumns: `180px repeat(${props.calendarDays.length}, minmax(165px, 165px))`,
                }}
              >
                <div className="border-r border-slate-800/80 px-4 py-3 text-sm font-semibold text-white">
                  {tx("Channels")}
                </div>
                {props.calendarDays.map((day) => (
                  <div
                    key={day.toISOString()}
                    className="border-r border-slate-800/80 px-3 py-2.5 text-sm"
                  >
                    <p className="font-semibold text-white">
                      {formatDateWithWeekday(day)}
                    </p>
                  </div>
                ))}
              </div>
              {visibleChannels.map((channel) => (
                <div
                  key={channel.id}
                  className="border-b border-slate-900/60 last:border-b-0"
                  style={{
                    display: "grid",
                    gridTemplateColumns: `180px repeat(${props.calendarDays.length}, minmax(165px, 165px))`,
                  }}
                >
                  <div className="sticky left-0 z-[1] border-r border-slate-800/80 bg-[#09111e] px-3 py-3">
                    <div className="flex items-center gap-2">
                      <TelegramEntityAvatar
                        imageUrl={channel.photoUrl}
                        kind="channel"
                        alt={channel.title}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-white">
                          {channel.title}
                        </p>
                        {channel.username ? (
                          <p className="truncate text-xs text-neutral-500">
                            {channel.username}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  {props.calendarDays.map((day) => {
                    const dayKey = `${channel.id}:${dateKey(day)}`;
                    const slots = slotsByChannelDay.get(dayKey) ?? [];
                    const soldSlots = slots.filter((slot) =>
                      Boolean(slot.existingPlacement),
                    );
                    const revenue = summarizeRevenue(soldSlots);
                    const summary = daySummariesByChannelDay.get(dayKey);
                    const organicCount = summary?.organicPostsCountForDay ?? 0;
                    const adSlotsCount =
                      summary?.adsCountForDay ?? soldSlots.length;
                    return (
                      <div
                        key={dayKey}
                        className="group/day min-h-20 border-r border-slate-900/60 p-1.5"
                      >
                        {loadingChannelIds.has(channel.id) ? (
                          <>
                            <Skeleton className="mb-2 h-3 w-24" />
                            <Skeleton className="h-10 w-full" />
                          </>
                        ) : failedChannelIds.has(channel.id) ? (
                          <ErrorState text={tx("Could not load slots.")} />
                        ) : (
                          <>
                            <div className="mb-1.5 flex items-start justify-between gap-2">
                              <div className="min-w-0 text-[10px] uppercase tracking-wide text-neutral-500">
                                <p>
                                  {organicCount}{" "}{tx("organic ·")}{" "}{adSlotsCount}{" "}{tx("slots")}
                                </p>
                                {revenue.length ? (
                                  <div className="mt-0.5 space-y-0.5 font-semibold normal-case tracking-normal text-emerald-300">
                                    {revenue.map((item) => (
                                      <p key={item.currency}>{item.label}</p>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                              {onCreateFromSlot ? <button
                                type="button"
                                onClick={() =>
                                  onCreateFromSlot(
                                    createManualSlot(channel, day),
                                  )
                                }
                                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-700/70 bg-emerald-950/80 px-2 py-1 text-[10px] font-semibold text-emerald-100 opacity-0 transition hover:border-emerald-500 focus-visible:opacity-100 group-hover/day:opacity-100"
                              >
                                <Plus size={11} aria-hidden="true" />
                                {tx("Add slot")}
                              </button> : null}
                            </div>
                            <div className="space-y-1.5">
                              {soldSlots.slice(0, 2).map(renderSlot)}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
