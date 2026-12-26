"use client";

import { Bot, Clock, Pencil } from "lucide-react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { hasCrossPromotionPostContent } from "../../cross-promotion-submit-validation";
import { BotButton, SendToMeButton, WizardPostComposer, type WizardBot } from "./post-dialogs";
import { PickRow, RowIcon, useCopy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

export type PostMode = "later" | "bot" | "write";

/** The post of one publication: later, forwarded through the bot or written here. */
export function PostStep({ post, mode, channel, bot, target, onMode, onPost }: {
  post: TelegramSystemBotPostDraft; mode: PostMode; channel?: TelegramChannel; bot: WizardBot;
  /** Where the bot puts the forwarded post, see `takeImported`. */
  target: string;
  onMode: (mode: PostMode) => void;
  onPost: (post: TelegramSystemBotPostDraft) => void;
}) {
  const { say } = useCopy();
  const ready = hasCrossPromotionPostContent(post);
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
    {mode === "bot" && <div className="mb-3"><BotButton bot={bot} target={target} className="w-full" /></div>}
    {(mode === "write" || mode === "bot" && ready) && <div className="mb-3">
      <WizardPostComposer post={post} channel={channel} onChange={onPost} underPreview={ready && <SendToMeButton bot={bot} post={post} />} />
    </div>}
  </div>;
}
