"use client";

import type { TelegramAdProduct } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { DateInput } from "@/components/ui/date-inputs";
import { TimeInput } from "@/components/ui/time-input";
import { Button, Select } from "@/components/ui/v2/primitives";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import type { Publication } from "./exits";
import { Avatar, Fold, useCopy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

/** The day, time and format of one publication channel by channel. */
export function ChannelDifferences({ item, ids, channels, products, onChange, onSame }: {
  item: Pick<Publication, "settings" | "date" | "time">;
  ids: readonly string[];
  channels: readonly TelegramChannel[];
  /** Left out where nothing is sold by format. */
  products?: Readonly<Record<string, readonly TelegramAdProduct[]>>;
  onChange: (channelId: string, key: "dates" | "times" | "formatIds", value: string) => void;
  onSame: () => void;
}) {
  const { say, locale } = useCopy(), { settings } = item;
  return <Fold title={say("Разное по каналам", "Different per channel")}>
    {ids.map((id) => {
      const channel = channels.find((one) => one.id === id), title = channel?.title ?? "—", formats = products?.[id] ?? [];
      return <div key={id} className={styles.exit}>
        <header><Avatar channel small name={title} photoUrl={channel?.photoUrl} /><b>{channelName(title)}</b></header>
        <div className={styles.fields}>
          <DateInput value={settings.dates?.[id] || item.date} aria-label={`${say("Дата", "Date")}: ${title}`} frameLabel={say("Дата", "Date")} onChange={(event) => onChange(id, "dates", event.target.value)} />
          <TimeInput value={settings.times[id] || item.time} aria-label={`${say("Время", "Time")}: ${title}`} frameLabel={say("Время", "Time")} onChange={(event) => onChange(id, "times", event.target.value)} />
          {formats.length > 0 && <Select value={settings.formatIds[id] ?? ""} aria-label={`${say("Формат", "Format")}: ${title}`} frameLabel={say("Формат", "Format")} onChange={(event) => onChange(id, "formatIds", event.target.value)}>
            <option value="" hidden>{say("Формат", "Format")}</option>
            {formats.map((one) => <option key={one.id} value={one.id}>{adProductLabel(one.name, locale === "ru")}</option>)}
          </Select>}
        </div>
      </div>;
    })}
    <Button variant="secondary" className="mt-2 w-full" onClick={onSame}>{say("Сделать одинаковым", "Make them the same")}</Button>
  </Fold>;
}
