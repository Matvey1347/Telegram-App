"use client";

import { CalendarDays } from "lucide-react";
import { useState, type RefObject } from "react";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { Chip, StepField, StepFold, StepGroup, StepHint, StepSwitch } from "@/components/ui/v2/step-parts";
import type { TelegramChannel } from "@/lib/api";
import { addAdSalePlacementDate } from "@/lib/features/growth/ad-sales-bulk-date-builder";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { zoneLabel } from "@/lib/zone-label";
import { useI18n } from "@/providers/i18n-provider";
import { applyProductToPlacement } from "../../ad-sale-placement-draft";
import { PlacementSettings } from "./placement-settings";
import { dayLabel, shiftDay, type NewSale } from "./shared";
import { DAYS_AHEAD, type FreeTimes } from "./use-free-times";

const shared = (values: string[]) => values.length && values.every(value => value === values[0]) ? values[0] : "";

export function WhenStep({ sale, channels, timezone, times: freeTimes, timeTouchedRef, dayTouchedRef, onEdit }: {
  sale: NewSale;
  channels: TelegramChannel[];
  timezone: string;
  times: FreeTimes;
  /** Set once a time was chosen, restored or came with the slot: it is never replaced by a suggestion. */
  timeTouchedRef: RefObject<boolean>;
  /** The same for the days. */
  dayTouchedRef: RefObject<boolean>;
  /** The user changed an answer here; a suggested time does not count. */
  onEdit: () => void;
}) {
  const i18n = useI18n(), { t } = i18n, ru = i18n.locale === "ru";
  const { placements, productsByChannelId } = sale;
  const [otherDay, setOtherDay] = useState(false);
  const [ownTime, setOwnTime] = useState(false);
  const dates = [...new Set(sale.placementDates.filter(Boolean))].sort();
  const on = (date?: string) => date ? placements.filter(item => item.date === date) : placements;
  const timeOf = (date?: string) => shared(on(date).map(item => item.time));
  const formatOf = (date?: string) => shared(on(date).map(item => productsByChannelId[item.channelId]?.find(product => product.id === item.productId)?.name ?? ""));
  const [timesByDay, setTimesByDay] = useState(() => dates.length > 1 && !timeOf());
  const [formatsByDay, setFormatsByDay] = useState(() => dates.length > 1 && !formatOf() && placements.some(item => item.productId));
  const { today, free, nearest, ready, pending, failed } = freeTimes;
  const near = [0, 1, 2, 3, 4, 5].map(days => shiftDay(today, days));

  const setTime = (time: string, date?: string) => sale.setPlacements(current =>
    current.map(item => !date || item.date === date ? { ...item, time } : item));
  const chooseTime = (time: string, date?: string) => { timeTouchedRef.current = true; onEdit(); setTime(time, date); };
  const setFormat = (name: string, date?: string) => { onEdit(); sale.setPlacements(current => current.map(item => {
    const product = !date || item.date === date ? productsByChannelId[item.channelId]?.find(candidate => candidate.name === name) : undefined;
    return product ? applyProductToPlacement(item, product) : item;
  })); };
  const setDates = (next: string[]) => {
    dayTouchedRef.current = true;
    onEdit();
    sale.setPlacementDates(next);
    if (next[0]) sale.setPlacementDateRange({ from: next[0], to: next[0] });
  };

  const times = (date?: string) => {
    const list = free(date ? [date] : dates), value = timeOf(date), own = ownTime || !pending && !list.includes(value);
    return <StepGroup key={`time-${date}`} title={`${t("newSale.time")}, ${zoneLabel(timezone, ru)}${date ? ` · ${dayLabel(i18n, date, today)}` : ""}`}
      hint={pending ? t("newSale.slotsLoading") : failed ? t("newSale.slotsFailed") : !ready ? undefined : !nearest && !list.length ? t("newSale.noNearSlots", { days: DAYS_AHEAD }) : t(list.length ? sale.effectiveChannelIds.length > 1 ? "newSale.commonSlots" : "newSale.freeSlots" : placements.length > 1 ? "newSale.noCommonSlots" : "newSale.noSlots")}>
      <div className="nx-chips">
        {list.map(time => <Chip key={time} on={value === time} onClick={() => { setOwnTime(false); chooseTime(time, date); }}>{time}</Chip>)}
        <Chip on={own} onClick={() => setOwnTime(true)}>{own && value ? value : t("newSale.ownTime")}</Chip>
      </div>
      {own && <div className="mt-2"><StepField label={t("newSale.ownTime")}>
        <TimeInput noIcon aria-label={date ? `${t("newSale.ownTime")}: ${date}` : t("newSale.ownTime")} value={value}
          onChange={event => chooseTime(event.target.value, date)} />
      </StepField></div>}
    </StepGroup>;
  };
  // "1/24" means one hour on top and 24 hours in the feed; other names speak for themselves.
  const formatHint = (name: string) => {
    const [, top, feed] = /^(\d+)\/(\d+)$/.exec(name) ?? [];
    return top && feed ? t("newSale.formatHint", { top, feed }) : undefined;
  };
  const formats = (date?: string) => <StepGroup key={`format-${date}`} title={date ? `${t("newSale.format")} · ${dayLabel(i18n, date, today)}` : t("newSale.format")}
    hint={sale.commonFormats.length ? formatHint(formatOf(date)) : t("newSale.noCommonFormat")}>
    <div className="nx-chips">
      {sale.commonFormats.map(product => <Chip key={product.id} on={formatOf(date) === product.name} onClick={() => setFormat(product.name, date)}>{adProductLabel(product.name, ru)}</Chip>)}
    </div>
  </StepGroup>;
  const many = dates.length > 1;
  return <>
    <StepGroup title={t("newSale.day")} hint={t("newSale.severalDays")}>
      <div className="nx-chips">
        {[...near, ...dates.filter(date => !near.includes(date))].map(date => <Chip key={date} on={dates.includes(date)}
          onClick={() => setDates(dates.includes(date) ? dates.filter(item => item !== date) : addAdSalePlacementDate(dates, date))}>{dayLabel(i18n, date, today)}</Chip>)}
        <Chip style={{ borderStyle: "dashed" }} onClick={() => setOtherDay(value => !value)} aria-expanded={otherDay}><CalendarDays size={18} aria-hidden />{t("newSale.otherDay")}</Chip>
      </div>
      {otherDay && <div className="mt-2 [&_button]:min-h-11"><DateInput aria-label={t("newSale.otherDay")} value=""
        onChange={event => { if (event.target.value) { setDates(addAdSalePlacementDate(dates, event.target.value)); setOtherDay(false); } }} /></div>}
    </StepGroup>
    {many && timesByDay ? dates.map(date => times(date)) : times()}
    {many && formatsByDay ? dates.map(date => formats(date)) : formats()}
    {many && <StepFold title={t("newSale.differentByDay")}>
      <StepSwitch label={t("newSale.timeByDay")} checked={timesByDay} onChange={setTimesByDay} />
      <StepSwitch label={t("newSale.formatByDay")} checked={formatsByDay} onChange={setFormatsByDay} />
    </StepFold>}
    {(sale.leads || !sale.commonFormats.length) && <PlacementSettings sale={sale} channels={channels} prices={false} timeTouchedRef={timeTouchedRef} onEdit={onEdit} />}
    {placements.filter(item => item.conflict).map(item => <StepHint key={item.key}>
      <span role="alert" className="text-rose-300">{channels.find(channel => channel.id === item.channelId)?.title}: {item.conflict}</span></StepHint>)}
  </>;
}
