"use client";

import { useOptionalI18n } from "@/providers/i18n-provider";
import { channelName } from "@/lib/channel-name";
import { CalendarDays, Clock } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { TelegramAdProduct } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { DateInput } from "@/components/ui/date-inputs";
import { TimeInput } from "@/components/ui/time-input";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { zoneLabel } from "@/lib/zone-label";
import { ChannelDifferences } from "./channel-differences";
import { changeChannel, commonFormat, commonFormats, commonTime, dayHoldsWork, everyTimeChosen, exitSlots, followingSlots, publications, toggleDay, withDay, withFormat, withTime, type Exits } from "./exits";
import { isPastSlot, useNearestVpSlot, usePromotionSlots } from "./use-promotion-slots";
import { SlotChips, useCopy, Warning } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

// The board of "Today" is large and opens on a tap only.
const DaysCalendar = dynamic(() => import("./days-calendar"));

const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const newId = () => `publisher-${crypto.randomUUID()}`;

/** "Сегодня", "Пт 25", later than a week "Пт 25 янв.": the date is a calendar day already, so it is read in UTC. */
export function dayLabel(date: string, locale: string, today = "") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "—";
  if (date === today) return locale === "ru" ? "Сегодня" : "Today";
  const near = today && date > today && date < addDays(today, 7);
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-GB", { ...options, timeZone: "UTC" }).format(new Date(date));
  const weekday = part({ weekday: "short" });
  return `${weekday[0].toUpperCase()}${weekday.slice(1)} ${part({ day: "numeric", ...(near ? {} : { month: "short" }) })}`;
}

export function WhenStep({ exits, onChange, channels, products, timezone, repeatable, suggestTime, suggestDay = false, onSuggest, onTimeChosen, onDayChosen }: {
  exits: Exits;
  onChange: (exits: Exits) => void;
  channels: readonly TelegramChannel[];
  products: Readonly<Record<string, readonly TelegramAdProduct[]>>;
  timezone: string;
  /** Mutual promotion: several days and an advertising format. Own channels go out once and keep the post. */
  repeatable: boolean;
  /** Nobody chose the time yet: it follows the last slot that is free on the chosen days. */
  suggestTime: boolean;
  /** Nobody chose the day either: a mutual promotion starts on the nearest free slot kept for it. */
  suggestDay?: boolean;
  onSuggest: (exits: Exits) => void;
  onTimeChosen: () => void;
  onDayChosen?: () => void;
}) {
  const i18n = useOptionalI18n();
  const copy = useCopy(), { say, locale } = copy;
  const [ownTime, setOwnTime] = useState(false);
  /** The day a person tapped to take off while its publications hold something entered by hand. */
  const [leaving, setLeaving] = useState("");
  const [calendar, setCalendar] = useState(false);
  const today = channelLocalDateKey(new Date(), timezone);
  const [main] = publications(exits), time = commonTime(exits);
  const dates = publications(exits).map(({ date }) => date).filter(Boolean);
  const week = [0, 1, 2, 3, 4, 5].map((days) => addDays(today, days));
  const days = [...week, ...new Set(dates.filter((date) => !week.includes(date)))];
  // A channel may have a day of its own, so the slots are asked for every day anything goes out.
  const slots = usePromotionSlots(exits.publisherIds, exitSlots(exits).map(({ date }) => date), timezone);
  const planned = exitSlots(exits), taken = slots.takenAt(planned);
  const past = planned.some((slot) => isPastSlot(slot, timezone));
  const following = followingSlots(exits), options = slots.options(following), free = slots.freeOn(following);
  const custom = !options.some((option) => option.time === time), single = dates.length === 1;
  const later = single ? free.find((option) => option > time) : undefined;
  const formats = commonFormats(exits.publisherIds, products), format = commonFormat(exits, products);
  const product = Object.values(products).flat().find(({ name }) => name === format);
  const kept = product?.deleteAfterHours ?? product?.feedDurationHours;
  const nearest = useNearestVpSlot(exits.publisherIds, timezone, repeatable && suggestDay);
  const vpTime = repeatable ? free.find((option) => slots.vpTimes.has(option)) : undefined;
  const suggested = suggestTime && !nearest.loading && !everyTimeChosen(exits)
    ? nearest.slot ?? { date: exits.date, time: vpTime ?? free.at(-1) ?? time } : undefined;
  useEffect(() => {
    if (suggested && (suggested.time !== time || suggested.date !== exits.date)) onSuggest(withTime(suggested.date === exits.date ? exits : withDay(exits, suggested.date), suggested.time));
  });
  const chooseTime = (next: string) => { onTimeChosen(); onDayChosen?.(); onChange(withTime(exits, next)); };
  const change = (date: string) => {
    setLeaving("");
    onDayChosen?.();
    onChange(repeatable ? toggleDay(exits, date, newId()) : withDay(exits, date));
  };
  // Tapping the same day again keeps the question: only its own button erases.
  const pick = (date: string) => repeatable && dayHoldsWork(exits, date) ? setLeaving(date) : change(date);

  return <>
    <h4 className={styles.title}>{say("День", "Day")}</h4>
    <div className={styles.chips}>
      {days.map((date) => <button key={date} type="button" aria-pressed={dates.includes(date)} onClick={() => pick(date)}>
        {dayLabel(date, locale, today)}
      </button>)}
      <DateInput key={dates.join()} value="" min={today} placeholder={say("Другой", "Other")} className={styles.other}
        aria-label={say("Другая дата", "Another date")} triggerLabel={i18n?.t("common.selectAnotherDate") ?? "Select another date"} onChange={(event) => event.target.value >= today && pick(event.target.value)} />
      <button type="button" onClick={() => setCalendar(true)}><CalendarDays size={18} aria-hidden />{say("Открыть календарик", "Open the calendar")}</button>
    </div>
    {/* One day is the whole answer; of several, the calendar stays for the next one. Taking a day off may ask first, under it. */}
    {calendar && <DaysCalendar dates={dates} onClose={() => setCalendar(false)}
      onPick={(date) => { pick(date); if (!repeatable || dates.includes(date)) setCalendar(false); }} />}
    {leaving && dayHoldsWork(exits, leaving) && <Warning title={`${say("Убрать день", "Take the day off")}: ${dayLabel(leaving, locale, today)}?`}
      action={say("Убрать", "Take off")} onAction={() => change(leaving)} keep={say("Оставить", "Keep")} onKeep={() => setLeaving("")}>
      {say("Пропадёт введённое для этого дня: пост, время и формат.", "What was entered for this day will be lost: the post, time and format.")}</Warning>}
    {repeatable && <p className={styles.hint}>{dates.length > 1
      ? `${say("Выйдет в эти дни", "Goes out on these days")}: ${dates.length}` : say("Можно выбрать несколько.", "You can pick several.")}</p>}

    <h4 className={styles.title}>{say("Время", "Time")}, {zoneLabel(timezone, locale === "ru")}</h4>
    <div role="group" aria-label={say("Время", "Time")} className={styles.chips}>
      <SlotChips options={options} value={time} onPick={(next) => { setOwnTime(false); chooseTime(next); }} />
      <button type="button" aria-pressed={custom} onClick={() => setOwnTime(true)}>
        <Clock size={18} aria-hidden />{custom && time ? time : say("Своё", "Custom")}
      </button>
    </div>
    {ownTime && <TimeInput value={time} aria-label={say("Своё время", "Custom time")}
      onChange={(event) => chooseTime(event.target.value)} />}
    {slots.failed
      ? <Warning title={say("Не удалось загрузить слоты", "Could not load slots")} action={say("Повторить", "Retry")} onAction={slots.retry} />
      : <p className={styles.hint} role="status">{!exits.publisherIds.length ? say("Сначала выбери каналы: здесь появятся их слоты и форматы.", "Choose the channels first: their slots and formats appear here.")
        : slots.loading ? say("Загружаю слоты…", "Loading slots…")
        : free.length ? exits.publisherIds.length > 1
          ? say("Слоты из расписания. Свободен тот, что свободен во всех выбранных каналах; занятый выбрать нельзя.", "Slots from the schedule. A free one is free in every chosen channel; a taken one cannot be chosen.")
          : say("Слоты из расписания канала. Занятый выбрать нельзя.", "Slots from the channel schedule. A taken one cannot be chosen.")
          : say("Свободных слотов нет. Поставь своё время или выбери другой день.", "No free slots. Set your own time or pick another day.")}</p>}

    {repeatable && exits.publisherIds.length > 0 && <>
      <h4 className={styles.title}>{say("Формат", "Format")}</h4>
      <div className={styles.chips}>
        {formats.map((name) => <button key={name} type="button" aria-pressed={name === format}
          onClick={() => onChange(withFormat(exits, name, products))}>{adProductLabel(name, locale === "ru")}</button>)}
      </div>
      {!formats.length ? <p className={styles.hint}>{say("Общего формата у этих каналов нет.", "These channels share no format.")}</p>
        : format && <p className={styles.hint}>{kept
          ? say(`Пост удалится через ${kept} ч.`, `The post is removed after ${kept} h.`) : say("Пост останется в канале.", "The post stays in the channel.")}</p>}
    </>}

    {taken.length > 0 ? <Warning title={say("Место уже занято", "The slot is taken")}
      action={later && say(`Сдвинуть на ${later}`, `Move to ${later}`)} onAction={() => later && chooseTime(later)}>
      {taken.slice(0, 3).map((slot) => <div key={`${slot.channelId}-${slot.date}`}>
        «{channelName(channels.find(({ id }) => id === slot.channelId)?.title)}», {dayLabel(slot.date, locale, today)} {slot.time}{slot.title && `: ${slot.title}`}
      </div>)}
    </Warning>
      : past ? <Warning title={say("Это время уже прошло", "This time has passed")}>{say("Выбери другое время или день.", "Pick another time or day.")}</Warning>
        : !custom && <p className={styles.ok}>{say("Время свободно.", "The time is free.")}</p>}

    {!repeatable && exits.publisherIds.length > 1 && exits.date && <ChannelDifferences item={main} ids={exits.publisherIds} channels={channels}
      onChange={(id, key, value) => { if (key === "times") onTimeChosen(); onChange(changeChannel(exits, main.id, id, key, value)); }}
      onSame={() => onChange(withDay(withTime(exits, exits.time), exits.date))} />}
  </>;
}
