"use client";

import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { Chip, StepField, StepFold, StepGroup, StepHint, StepSwitch } from "@/components/ui/v2/step-parts";
import { AD_DEFAULT_TOP_MINUTES } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { addAdSalePlacementDate } from "@/lib/features/growth/ad-sales-bulk-date-builder";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { zoneLabel } from "@/lib/zone-label";
import { PostsUnderTopsNotice } from "../../../../telegram/telegram/posts-under-tops-notice";
import { useI18n } from "@/providers/i18n-provider";
import { applyProductToPlacement } from "../../ad-sale-placement-draft";
import { formatLabel } from "../../ad-format-choice";
import { TopChoice } from "../top-choice";
import { isTimeUnanswered, isTimeUnconfirmed } from "../../ad-sale-placement-time";
import { PlacementSettings } from "./placement-settings";
import { isTimeWrong } from "./sale-problems";
import { dayLabel, shiftDay, type NewSale } from "./shared";
import { DAYS_AHEAD, saleDays, type FreeTimes } from "./use-free-times";
import { channelName } from "@/lib/channel-name";

const shared = (values: string[]) => values.length && values.every(value => value === values[0]) ? values[0] : "";

const timesOf = (items: readonly { time: string }[]) => [...new Set(items.map(item => item.time))].sort().join(", ");

export function WhenStep({ sale, channels, timezone, times: freeTimes, onEdit }: {
  sale: NewSale;
  channels: TelegramChannel[];
  timezone: string;
  times: FreeTimes;
  /** The user changed an answer here; a suggested time does not count. */
  onEdit: () => void;
}) {
  const i18n = useI18n(), { t } = i18n, ru = i18n.locale === "ru";
  const { placements, productsByChannelId } = sale;
  const [otherDay, setOtherDay] = useState(false);
  const [ownTime, setOwnTime] = useState(false);
  const dates = [...new Set(sale.placementDates.filter(Boolean))].sort();
  const timeDates = saleDays(sale);
  const on = (date?: string) => date ? placements.filter(item => item.date === date) : placements;
  const timeOf = (date?: string) => shared(on(date).map(item => item.time));
  const productOf = (item: typeof placements[number]) => productsByChannelId[item.channelId]?.find(product => product.id === item.productId);
  const formatOf = (date?: string) => shared(on(date).map(item => productOf(item)?.name ?? ""));
  // One hour unless the sale says otherwise; placements that differ show no time until one is chosen for all.
  const topOf = (date?: string) => Number(shared(on(date).map(item => String(item.topMinutes ?? productOf(item)?.topDurationMinutes ?? AD_DEFAULT_TOP_MINUTES)))) || undefined;
  const setTop = (topMinutes: number, date?: string) => { onEdit(); sale.setPlacements(current => current.map(item => !date || item.date === date ? { ...item, topMinutes } : item)); };
  // Days with different times are shown one by one, unless the user has just asked for one time.
  const [timesChoice, setTimesByDay] = useState<boolean | null>(null);
  const timesByDay = timesChoice ?? (timeDates.length > 1 && !timeOf());
  const [formatsByDay, setFormatsByDay] = useState(() => dates.length > 1 && !formatOf() && placements.some(item => item.productId));
  const { today, free, status, problemAt, pending } = freeTimes;
  const near = [0, 1, 2, 3, 4, 5].map(days => shiftDay(today, days));

  const chooseTime = (time: string, date?: string) => {
    onEdit();
    if (date) setTimesByDay(true);
    sale.setPlacements(current => current.map(item => !date || item.date === date ? { ...item, time, autoTime: null } : item));
  };
  /** The times of an older draft are only a proposal: one tap keeps them all, also when the days differ. */
  const unconfirmed = placements.filter(isTimeUnconfirmed);
  const keepTimes = () => <Chip disabled={pending} onClick={() => {
    onEdit();
    setOwnTime(false);
    sale.setPlacements(current => current.map(item => isTimeUnconfirmed(item) ? { ...item, autoTime: null } : item));
  }}>{t("newSale.keepTime", { time: timesOf(unconfirmed) })}</Chip>;
  /** It is clear at once whether the places are still there. */
  const fromDraft = (items: typeof placements) => {
    const where = (problem: "taken" | "past") => items.filter(item => problemAt(item.channelId, item.date, item.time) === problem)
      .map(item => `${channels.find(channel => channel.id === item.channelId)?.title ?? item.channelId}, ${dayLabel(i18n, item.date, today)} ${item.time}`).join("; ");
    const taken = where("taken"), past = where("past");
    return <StepHint>{t("newSale.draftTime", { time: timesOf(items) })}
      {taken && <span className="block text-rose-300">{t("newSale.draftTimeTaken", { where: taken })}</span>}
      {past && <span className="block text-rose-300">{t("newSale.draftTimePast", { where: past })}</span>}</StepHint>;
  };
  /** A chosen time may hold for channels added after it was chosen: one taken there is said aloud. */
  const chosenTaken = placements.filter(item => item.autoTime === null && !item.telegramPostId && problemAt(item.channelId, item.date, item.time) === "taken")
    .map(item => `${channelName(channels.find(channel => channel.id === item.channelId)?.title)}, ${dayLabel(i18n, item.date, today)} ${item.time}`).join("; ");
  const setFormat = (name: string, date?: string) => { onEdit(); sale.setPlacements(current => current.map(item => {
    const product = !date || item.date === date ? productsByChannelId[item.channelId]?.find(candidate => candidate.name === name) : undefined;
    return product ? applyProductToPlacement(item, product) : item;
  })); };
  const setDates = (next: string[]) => {
    sale.setDayChosen(true);
    onEdit();
    setTimesByDay(value => value || null);
    sale.setPlacementDates(next);
    if (next[0]) sale.setPlacementDateRange({ from: next[0], to: next[0] });
  };
  const times = (date?: string) => {
    const days = date ? [date] : timeDates, list = free(days), key = status(days);
    const old = on(date).filter(isTimeUnconfirmed);
    // An unanswered time is nobody's: it is neither shown nor accepted.
    const value = on(date).some(isTimeUnanswered) ? "" : timeOf(date), own = ownTime || !pending && !old.length && !list.includes(value);
    return <StepGroup key={`time-${date}`} title={`${t("newSale.time")}, ${zoneLabel(timezone, ru)}${date ? ` · ${dayLabel(i18n, date, today)}` : ""}`}
      hint={key && t(key, { days: DAYS_AHEAD })}>
      <div className="nx-chips">
        {old.length > 0 && old.length === unconfirmed.length && keepTimes()}
        {list.map(time => <Chip key={time} on={!own && value === time} onClick={() => { setOwnTime(false); chooseTime(time, date); }}>{time}</Chip>)}
        <Chip on={own} onClick={() => setOwnTime(true)}>{own && value && !list.includes(value) ? value : t("newSale.ownTime")}</Chip>
      </div>
      {old.length > 0 && (old.length === unconfirmed.length ? fromDraft(old) : <StepHint>{t("newSale.draftTime", { time: timesOf(old) })}</StepHint>)}
      {own && <div className="mt-2"><StepField label={t("newSale.ownTime")} invalid={on(date).some(isTimeWrong)}>
        <TimeInput noIcon aria-label={date ? `${t("newSale.ownTime")}: ${date}` : t("newSale.ownTime")} value={value}
          onChange={event => chooseTime(event.target.value, date)} />
      </StepField></div>}
    </StepGroup>;
  };
  const byDay = timeDates.length > 1 && timesByDay;
  // "1/24" means one hour on top and 24 hours in the feed; other names speak for themselves.
  const formatHint = (name: string) => {
    const [, top, feed] = /^(\d+)\/(\d+)$/.exec(name) ?? [];
    return top && feed ? t("newSale.formatHint", { top, feed }) : undefined;
  };
  const formats = (date?: string) => <StepGroup key={`format-${date}`} title={date ? `${t("newSale.format")} · ${dayLabel(i18n, date, today)}` : t("newSale.format")}
    hint={sale.commonFormats.length ? formatHint(formatLabel(formatOf(date), topOf(date))) : t("newSale.noCommonFormat")}>
    <div className="nx-chips">
      {sale.commonFormats.map(product => <Chip key={product.id} on={formatOf(date) === product.name} onClick={() => setFormat(product.name, date)}>
        {adProductLabel(formatOf(date) === product.name ? formatLabel(product.name, topOf(date)) : product.name, ru)}</Chip>)}
    </div>
    {sale.commonFormats.length > 0 && <TopChoice minutes={topOf(date)} onChange={minutes => setTop(minutes, date)} />}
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
    {byDay && !timeDates.some(date => unconfirmed.every(item => item.date === date)) && <StepGroup title={`${t("newSale.time")}, ${zoneLabel(timezone, ru)}`}>
      <div className="nx-chips">{keepTimes()}</div>
      {fromDraft(unconfirmed)}
    </StepGroup>}
    {byDay ? timeDates.map(date => times(date)) : times()}
    {chosenTaken && <StepHint><span role="alert" className="text-rose-300">{t("newSale.draftTimeTaken", { where: chosenTaken })}</span></StepHint>}
    {many && formatsByDay ? dates.map(date => formats(date)) : formats()}
    {many && <StepFold title={t("newSale.differentByDay")}>
      <StepSwitch label={t("newSale.timeByDay")} checked={timesByDay} onChange={setTimesByDay} />
      <StepSwitch label={t("newSale.formatByDay")} checked={formatsByDay} onChange={setFormatsByDay} />
    </StepFold>}
    {(sale.leads || !sale.commonFormats.length) && <PlacementSettings sale={sale} channels={channels} prices={false} onEdit={onEdit} />}
    <PostsUnderTopsNotice placements={placements} productsByChannelId={productsByChannelId} channels={channels} />
    {placements.filter(item => item.conflict).map(item => <StepHint key={item.key}>
      <span role="alert" className="text-rose-300">{channelName(channels.find(channel => channel.id === item.channelId)?.title)}: {item.conflict}</span></StepHint>)}
  </>;
}
