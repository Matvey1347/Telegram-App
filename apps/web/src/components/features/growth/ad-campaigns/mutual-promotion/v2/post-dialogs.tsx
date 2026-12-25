"use client";

import { Bot, Send } from "lucide-react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { MutualPromotionPostComposer } from "../mutual-promotion-post-composer";
import { useCopy } from "./wizard-parts";

type FlowStatus = "idle" | "working" | "waiting" | "done";
/** The system bot as the wizard needs it. A target names the post the forwarded message lands in. */
export type WizardBot = {
  connected: boolean;
  importStatus: (target: string) => FlowStatus;
  sendStatus: FlowStatus;
  error: string;
  take: (target: string) => void;
  cancel: () => void;
  send: (post: TelegramSystemBotPostDraft) => void;
};

/** "From the bot", and while the bot waits for the post, a way to stop waiting. */
export function BotButton({ bot, target, className }: { bot: WizardBot; target: string; className?: string }) {
  const { say } = useCopy(), status = bot.importStatus(target);
  const waiting = status === "waiting";
  return <Button variant="secondary" className={className} loading={status === "working"} disabled={!bot.connected}
    title={bot.connected ? undefined : say("Системный бот не подключён", "The system bot is not connected")}
    onClick={() => waiting ? bot.cancel() : bot.take(target)}>
    {status !== "working" && <Bot size={18} aria-hidden />}
    {waiting ? say("Жду пост… Отменить", "Waiting… Cancel") : say("Из бота", "From the bot")}
  </Button>;
}

export function SendToMeButton({ bot, post }: { bot: WizardBot; post: TelegramSystemBotPostDraft }) {
  const { say } = useCopy();
  return <Button variant="secondary" loading={bot.sendStatus === "working"} disabled={!bot.connected} onClick={() => bot.send(post)}>
    {bot.sendStatus !== "working" && <Send size={18} aria-hidden />}
    {bot.sendStatus === "done" ? say("Отправлено", "Sent") : say("Прислать мне в бот", "Send to me in the bot")}
  </Button>;
}

export function PostEditorDialog({ title, post, channel, bot, target, onChange, onClose, onDone = onClose }: {
  title: string; post: TelegramSystemBotPostDraft; channel?: TelegramChannel; bot: WizardBot; target: string;
  onChange: (post: TelegramSystemBotPostDraft) => void; onClose: () => void;
  /** "Done", when it means more than going back. */
  onDone?: () => void;
}) {
  const { say } = useCopy();
  return <Modal open stableHeight title={title} onClose={onClose} closeLabel={say("Назад", "Back")}
    footer={<Button className="w-full" onClick={onDone}>{say("Готово", "Done")}</Button>}>
    <div data-nx-wide className="space-y-3 pt-2">
      <BotButton bot={bot} target={target} className="w-full" />
      <MutualPromotionPostComposer draft={post} channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl}
        channelId={channel?.id} onChange={onChange} />
    </div>
  </Modal>;
}

export function PostPreviewDialog({ post, channel, bot, onClose }: {
  post: TelegramSystemBotPostDraft; channel?: TelegramChannel; bot: WizardBot; onClose: () => void;
}) {
  const { say } = useCopy();
  return <Modal open title={say("Так будет в Telegram", "How it looks in Telegram")} onClose={onClose} closeLabel={say("Назад", "Back")}
    footer={<div className="grid"><SendToMeButton bot={bot} post={post} /></div>}>
    <TelegramPostPreview compact channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl} text={post.text}
      plainText={post.plainText} formattedHtml={post.formattedHtml} imageUrls={post.imageUrls} mediaItems={post.mediaItems} buttonRows={post.buttonRows} />
  </Modal>;
}
