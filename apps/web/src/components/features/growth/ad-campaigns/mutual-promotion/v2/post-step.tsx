"use client";

import { Bot, Clock, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { DateInput } from "@/components/ui/date-inputs";
import { TimeInput } from "@/components/ui/time-input";
import { hasCrossPromotionPostContent } from "../../cross-promotion-submit-validation";
import { addExit, changeExit, exitDate, exitSlots, exitTime, mainId, removeExit, withPublicationPost, type Exits } from "./exits";
import { BotButton, PostEditorDialog, SendToMeButton, WizardPostComposer, type WizardBot } from "./post-dialogs";
import { usePromotionSlots } from "./use-promotion-slots";
import { PickRow, RowIcon, SlotChips, useCopy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

export type PostMode = "later" | "bot" | "write";

/** What goes out on my side: later, forwarded through the bot or written here; plus repeats on other days. */
export function PostStep({ exits, mode, channel, bot, timezone, onMode, onExits }: {
  exits: Exits; mode: PostMode; channel?: TelegramChannel; bot: WizardBot; timezone: string;
  onMode: (mode: PostMode) => void;
  /** Applied to the answers as they are now: an upload finishing late must not bring an old schedule back. */
  onExits: (change: (current: Exits) => Exits) => void;
}) {
  const { say } = useCopy();
  const [editing, setEditing] = useState("");
  const ready = hasCrossPromotionPostContent(exits.post);
  const repeat = exits.additionalPublisherPosts.find((item) => item.id === editing);
  // The same days as the time above asks for, so both read one answer of the server.
  const slots = usePromotionSlots(exits.publisherIds, exitSlots(exits).map(({ date }) => date), timezone);
  const options = [
    { value: "later", icon: Clock, tone: "bg-neutral-800", title: say("Добавить позже", "Add later"), hint: say("сохраним черновиком, в расписание не встанет", "saved as a draft, not scheduled") },
    { value: "bot", icon: Bot, tone: "bg-sky-950 text-sky-300", title: say("Из бота", "From the bot"), hint: say("перешли пост системному боту", "forward the post to the system bot") },
    { value: "write", icon: Pencil, tone: "bg-sky-950 text-sky-300", title: say("Написать здесь", "Write here"), hint: say("редактор и предпросмотр", "editor and preview") },
  ] as const;
  return <div data-nx-wide={mode !== "later" || undefined}>
    <div role="radiogroup" className={styles.group}>
      {options.map(({ value, icon: Icon, tone, title, hint }) => <PickRow key={value} role="radio" aria-checked={mode === value}
        left={<RowIcon tone={tone}><Icon size={20} /></RowIcon>} title={title} caption={hint} right={<span className={styles.dot} />} onClick={() => onMode(value)} />)}
    </div>
    {bot.error && <p role="alert" className={styles.warn}>{bot.error}</p>}
    {mode === "bot" && <div className="mb-3"><BotButton bot={bot} target="post" className="w-full" /></div>}
    {(mode === "write" || mode === "bot" && ready) && <div className="mb-3">
      <WizardPostComposer post={exits.post} channel={channel} onChange={(post) => onExits((current) => withPublicationPost(current, mainId(exits), post))}
        underPreview={ready && <SendToMeButton bot={bot} post={exits.post} />} />
    </div>}
    {exits.additionalPublisherPosts.map((item, index) => {
      const name = `${say("Ещё публикация", "One more post")} ${index + 1}`;
      return <div key={item.id} className={styles.exit}>
        <header><b>{name}</b>
          <button type="button" className={styles.link} aria-label={`${say("Другой пост", "Another post")}: ${name}`} onClick={() => setEditing(item.id)}>{say("Другой пост", "Another post")}</button>
          <button type="button" className={`${styles.link} !text-rose-300`} aria-label={`${say("Убрать", "Remove")}: ${name}`} onClick={() => onExits((current) => removeExit(current, item.id))}>{say("Убрать", "Remove")}</button></header>
        <div className={styles.fields}>
          <DateInput value={exitDate(item)} aria-label={`${say("Дата", "Date")}: ${name}`} onChange={(event) => onExits((current) => changeExit(current, item.id, { date: event.target.value }))} />
          <TimeInput value={exitTime(item)} aria-label={`${say("Время", "Time")}: ${name}`} onChange={(event) => onExits((current) => changeExit(current, item.id, { time: event.target.value }))} />
        </div>
        <div role="group" aria-label={`${say("Слоты", "Slots")}: ${name}`} className={styles.chips}><SlotChips options={slots.options(exits.publisherIds.map((channelId) => ({ channelId, date: item.settings.dates?.[channelId] || exitDate(item) })))} value={exitTime(item)}
          onPick={(time) => onExits((current) => changeExit(current, item.id, { time }))} /></div>
      </div>;
    })}
    <PickRow left={<RowIcon tone="bg-neutral-800"><Plus size={20} /></RowIcon>} title={say("Добавить ещё публикацию", "Add one more post")}
      caption={say("если партнёр просит выйти больше одного раза", "if the partner asks for more than one post")}
      onClick={() => onExits((current) => addExit(current, nextDay(current), `publisher-${crypto.randomUUID()}`))} />
    {repeat && <PostEditorDialog title={say("Другой пост", "Another post")} post={repeat.post} channel={channel} bot={bot} target={`publisher:${repeat.id}`}
      onChange={(post) => onExits((current) => withPublicationPost(current, repeat.id, post))} onClose={() => setEditing("")} />}
  </div>;
}

function nextDay(exits: Exits) {
  const last = [exits.date, ...exits.additionalPublisherPosts.map(exitDate)].filter(Boolean).sort().at(-1);
  return last ? new Date(Date.parse(last) + 86_400_000).toISOString().slice(0, 10) : "";
}
