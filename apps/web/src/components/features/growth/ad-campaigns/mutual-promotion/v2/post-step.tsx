"use client";

import { Bot, Clock, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { DateInput } from "@/components/ui/date-inputs";
import { TimeInput } from "@/components/ui/time-input";
import { hasCrossPromotionPostContent } from "../../cross-promotion-submit-validation";
import { MutualPromotionPostComposer } from "../mutual-promotion-post-composer";
import { addExit, changeExit, exitDate, exitTime, removeExit, mainId, withPublicationPost, type Exits } from "./exits";
import { BotButton, PostEditorDialog, SendToMeButton, type WizardBot } from "./post-dialogs";
import { PickRow, RowIcon, useCopy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

export type PostMode = "later" | "bot" | "write";

/** What goes out on my side: later, forwarded through the bot or written here; plus repeats on other days. */
export function PostStep({ exits, mode, channel, bot, onMode, onExits }: {
  exits: Exits; mode: PostMode; channel?: TelegramChannel; bot: WizardBot;
  onMode: (mode: PostMode) => void;
  /** Applied to the answers as they are now: an upload finishing late must not bring an old schedule back. */
  onExits: (change: (current: Exits) => Exits) => void;
}) {
  const { say } = useCopy();
  const [editing, setEditing] = useState("");
  const ready = hasCrossPromotionPostContent(exits.post);
  const repeat = exits.additionalPublisherPosts.find((item) => item.id === editing);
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
    {(mode === "write" || mode === "bot" && ready) && <div className="mb-3 space-y-3">
      <MutualPromotionPostComposer draft={exits.post} channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl} channelId={channel?.id} onChange={(post) => onExits((current) => withPublicationPost(current, mainId(exits), post))} />
      {ready && <SendToMeButton bot={bot} post={exits.post} />}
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
