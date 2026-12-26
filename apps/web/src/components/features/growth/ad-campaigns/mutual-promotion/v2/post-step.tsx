"use client";

import { useState } from "react";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { Button } from "@/components/ui/v2/primitives";
import { Bot, Clock, Pencil } from "lucide-react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { hasCrossPromotionPostContent } from "../../cross-promotion-submit-validation";
import { BotButton, PostEditorDialog, SendToMeButton, WizardPostComposer, type WizardBot } from "./post-dialogs";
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
  const [editing, setEditing] = useState(false);
  const ready = hasCrossPromotionPostContent(post);
  const options = [
    { value: "later", icon: Clock, tone: "bg-neutral-800", title: say("Добавить позже", "Add later"), hint: say("сохраним черновиком, в расписание не встанет", "saved as a draft, not scheduled") },
    { value: "bot", icon: Bot, tone: "bg-sky-950 text-sky-300", title: say("Из бота", "From the bot"), hint: say("перешли пост системному боту", "forward the post to the system bot") },
    { value: "write", icon: Pencil, tone: "bg-sky-950 text-sky-300", title: say("Написать здесь", "Write here"), hint: say("редактор и предпросмотр", "editor and preview") },
  ] as const;
  return <div>
    <div role="radiogroup" className={styles.group}>
      {options.map(({ value, icon: Icon, tone, title, hint }) => <PickRow key={value} role="radio" aria-checked={mode === value}
        left={<RowIcon tone={tone}><Icon size={20} /></RowIcon>} title={title} caption={hint} right={<span className={styles.dot} />} onClick={() => { setEditing(false); onMode(value); }} />)}
    </div>
    {bot.error && <p role="alert" className={styles.warn}>{bot.error}</p>}
    {mode === "bot" && !ready && <div className="mb-3"><BotButton bot={bot} target={target} className="w-full" /></div>}
    {mode === "write" && <div className="mb-3">
      <WizardPostComposer stacked post={post} channel={channel} onChange={onPost} underPreview={ready && <SendToMeButton bot={bot} post={post} />} />
    </div>}
    {mode === "bot" && ready && <div className="my-3 grid gap-2">
      <TelegramPostPreview compact channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl}
        text={post.text} plainText={post.plainText} formattedHtml={post.formattedHtml} imageUrls={post.imageUrls}
        mediaItems={post.mediaItems} buttonRows={post.buttonRows} />
      <Button variant="secondary" onClick={() => setEditing(true)}>{say("Редактировать", "Edit")}</Button>
      <BotButton bot={bot} target={target} />
      <SendToMeButton bot={bot} post={post} />
    </div>}
    {mode === "bot" && editing && <PostEditorDialog title={say("Редактировать пост", "Edit post")} post={post} channel={channel}
        bot={bot} target={target} showBot={false} onChange={onPost} onClose={() => setEditing(false)} />}
  </div>;
}
