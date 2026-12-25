"use client";

import { Clock } from "lucide-react";
import { useEffect, useState } from "react";
import type { TelegramAdProduct } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { DateInput } from "@/components/ui/date-inputs";
import { TimeInput } from "@/components/ui/time-input";
import { Button, Select } from "@/components/ui/v2/primitives";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { zoneLabel } from "@/lib/zone-label";
import { chosenFormat, commonFormats, exitDate, exitSlots, followingSlots, toggleDay, withDay, withFormat, withTime, type Exits } from "./exits";
import { isPastSlot, usePromotionSlots } from "./use-promotion-slots";
import { Avatar, Fold, SlotChips, useCopy, Warning } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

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

export function WhenStep({ exits, onChange, channels, products, timezone, repeatable, suggestTime, onSuggest, onTimeChosen }: {
  exits: Exits;
  onChange: (exits: Exits) => void;
  channels: readonly TelegramChannel[];
  products: Readonly<Record<string, readonly TelegramAdProduct[]>>;
  timezone: string;
  /** Mutual promotion: several days and an advertising format. Own channels go out once and keep the post. */
  repeatable: boolean;
  /** Nobody chose the time yet: it follows the last slot that is free on the chosen days. */
  suggestTime: boolean;
  onSuggest: (exits: Exits) => void;
  onTimeChosen: () => void;
}) {
  const copy = useCopy(), { say, locale } = copy;
  const [ownTime, setOwnTime] = useState(false);
  const today = channelLocalDateKey(new Date(), timezone);
  const dates = [exits.date, ...exits.additionalPublisherPosts.map(exitDate)].filter(Boolean);
  const week = [0, 1, 2, 3, 4, 5].map((days) => addDays(today, days));
  const days = [...week, ...new Set(dates.filter((date) => !week.includes(date)))];
  // A channel may have a day of its own, so the slots are asked for every day anything goes out.
  const slots = usePromotionSlots(exits.publisherIds, exitSlots(exits).map(({ date }) => date), timezone);
  const planned = exitSlots(exits), taken = slots.takenAt(planned);
  const past = planned.some((slot) => isPastSlot(slot, timezone));
  const following = followingSlots(exits), options = slots.options(following), free = slots.freeOn(following);
  const custom = !options.some(({ time }) => time === exits.time), single = dates.length === 1;
  const later = single ? free.find((time) => time > exits.time) : undefined;
  const formats = commonFormats(exits.publisherIds, products), format = chosenFormat(exits.publisherIds, exits.publisherSettings, products);
  const product = Object.values(products).flat().find(({ name }) => name === format);
  const kept = product?.deleteAfterHours ?? product?.feedDurationHours;
  const suggested = suggestTime ? free.at(-1) : undefined;
  useEffect(() => { if (suggested && suggested !== exits.time) onSuggest(withTime(exits, suggested)); });
  const chooseTime = (time: string) => { onTimeChosen(); onChange(withTime(exits, time)); };
  const pick = (date: string) => {
    const next = repeatable ? toggleDay(exits, date, newId()) : withDay(exits, date);
    // Without the first day its repeat takes over, with the time a person may have set for it.
    const first = date === exits.date ? exits.additionalPublisherPosts[0] : undefined;
    if (first?.timeChosen || next.time !== exits.time) onTimeChosen();
    onChange(next);
  };
  const override = (id: string, key: "dates" | "times" | "formatIds", value: string) => {
    if (key === "times") onTimeChosen();
    onChange({ ...exits, publisherSettings: { ...exits.publisherSettings, [key]: { ...exits.publisherSettings[key], [id]: value } } });
  };

  return <>
    <h4 className={styles.title}>{say("День", "Day")}</h4>
    <div className={styles.chips}>
      {days.map((date) => <button key={date} type="button" aria-pressed={dates.includes(date)} onClick={() => pick(date)}>
        {dayLabel(date, locale, today)}
      </button>)}
      <DateInput key={dates.join()} value="" min={today} placeholder={say("Другой", "Other")} className={styles.other}
        aria-label={say("Другая дата", "Another date")} onChange={(event) => event.target.value >= today && pick(event.target.value)} />
    </div>
    {repeatable && <p className={styles.hint}>{dates.length > 1
      ? `${say("Выйдет в эти дни", "Goes out on these days")}: ${dates.length}` : say("Можно выбрать несколько.", "You can pick several.")}</p>}

    <h4 className={styles.title}>{say("Время", "Time")}, {zoneLabel(timezone, locale === "ru")}</h4>
    <div role="group" aria-label={say("Время", "Time")} className={styles.chips}>
      <SlotChips options={options} value={exits.time} onPick={(time) => { setOwnTime(false); chooseTime(time); }} />
      <button type="button" aria-pressed={custom} onClick={() => setOwnTime(true)}>
        <Clock size={18} aria-hidden />{custom && exits.time ? exits.time : say("Своё", "Custom")}
      </button>
    </div>
    {ownTime && <TimeInput value={exits.time} aria-label={say("Своё время", "Custom time")}
      onChange={(event) => chooseTime(event.target.value)} />}
    {slots.failed
      ? <Warning title={say("Не удалось загрузить слоты", "Could not load slots")} action={say("Повторить", "Retry")} onAction={slots.retry} />
      : <p className={styles.hint} role="status">{slots.loading ? say("Загружаю слоты…", "Loading slots…")
        : free.length ? exits.publisherIds.length > 1
          ? say("Слоты из расписания. Свободен тот, что свободен во всех выбранных каналах; занятый выбрать нельзя.", "Slots from the schedule. A free one is free in every chosen channel; a taken one cannot be chosen.")
          : say("Слоты из расписания канала. Занятый выбрать нельзя.", "Slots from the channel schedule. A taken one cannot be chosen.")
          : say("Свободных слотов нет. Поставь своё время или выбери другой день.", "No free slots. Set your own time or pick another day.")}</p>}

    {repeatable && <>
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
        «{channels.find(({ id }) => id === slot.channelId)?.title}», {dayLabel(slot.date, locale, today)} {slot.time}{slot.title && `: ${slot.title}`}
      </div>)}
    </Warning>
      : past ? <Warning title={say("Это время уже прошло", "This time has passed")}>{say("Выбери другое время или день.", "Pick another time or day.")}</Warning>
        : !custom && <p className={styles.ok}>{say("Время свободно.", "The time is free.")}</p>}

    {exits.publisherIds.length > 1 && exits.date && <Fold title={say("Разное по каналам", "Different per channel")}>
      {exits.publisherIds.map((id) => {
        const channel = channels.find((item) => item.id === id), title = channel?.title ?? "—", settings = exits.publisherSettings;
        return <div key={id} className={styles.exit}>
          <header><Avatar channel small name={title} photoUrl={channel?.photoUrl} /><b>{title}</b></header>
          <div className={styles.fields}>
            <DateInput value={settings.dates?.[id] || exits.date} aria-label={`${say("Дата", "Date")}: ${title}`}
              onChange={(event) => override(id, "dates", event.target.value)} />
            <TimeInput value={settings.times[id] || exits.time} aria-label={`${say("Время", "Time")}: ${title}`}
              onChange={(event) => override(id, "times", event.target.value)} />
            {repeatable && !!products[id]?.length && <Select value={settings.formatIds[id] ?? ""} aria-label={`${say("Формат", "Format")}: ${title}`}
              onChange={(event) => override(id, "formatIds", event.target.value)}>
              <option value="" hidden>{say("Формат", "Format")}</option>
              {products[id].map((item) => <option key={item.id} value={item.id}>{adProductLabel(item.name, locale === "ru")}</option>)}
            </Select>}
          </div>
        </div>;
      })}
      <Button variant="secondary" className="mt-2 w-full" onClick={() => onChange(withDay(withTime(exits, exits.time), exits.date))}>
        {say("Сделать одинаковым", "Make them the same")}
      </Button>
    </Fold>}
  </>;
}
