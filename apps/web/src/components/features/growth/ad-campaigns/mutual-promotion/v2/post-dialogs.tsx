"use client";

import { Bot, Send } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { normalizeTelegramPostMediaItems, type TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { TelegramPostDraftEditor } from "@/components/features/telegram/telegram/telegram-post-draft-editor";
import { telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";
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

/** The post editor of the wizard: no title field (the first line names the post) and a place right under the preview. */
export function WizardPostComposer({ post, channel, underPreview, onChange, stacked = false }: {
  post: TelegramSystemBotPostDraft; channel?: TelegramChannel; underPreview?: ReactNode; stacked?: boolean; onChange: (post: TelegramSystemBotPostDraft) => void;
}) {
  const { say } = useCopy();
  const [media, setMedia] = useState(false);
  const editor = useRef<HTMLDivElement>(null);
  const hasMedia = normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls).length > 0;
  useEffect(() => {
    if (media) editor.current?.querySelector<HTMLElement>('[data-editor-part="media"] [role="region"]')?.focus();
  }, [media]);
  return <div ref={editor}><TelegramPostDraftEditor draft={post} stacked={stacked} parts={{ text: true, media }}
    afterText={!media && <Button variant="secondary" onClick={() => setMedia(true)}>{hasMedia ? say("Редактировать медиа", "Edit media") : say("Добавить медиа", "Add media")}</Button>} channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl} channelId={channel?.id}
    titleField="hidden" previewFooter={underPreview && <div className="mt-3 grid">{underPreview}</div>}
    onChange={(next) => onChange({ ...next, title: telegramPreviewPlainText(next.text).trim().split("\n").find(Boolean)?.slice(0, 90) ?? "" })} /></div>;
}

export function PostEditorDialog({ title, post, channel, bot, target, onChange, onClose, onDone = onClose, showBot = true }: {
  title: string; post: TelegramSystemBotPostDraft; channel?: TelegramChannel; bot: WizardBot; target: string;
  onChange: (post: TelegramSystemBotPostDraft) => void; onClose: () => void;
  /** "Done", when it means more than going back. */
  onDone?: () => void;
  showBot?: boolean;
}) {
  const { say } = useCopy();
  return <Modal open stableHeight title={title} onClose={onClose} closeLabel={say("Назад", "Back")}
    footer={<Button className="w-full" onClick={onDone}>{say("Готово", "Done")}</Button>}>
    <div data-nx-wide className="space-y-3 pt-2">
      {showBot && <BotButton bot={bot} target={target} className="w-full" />}
      <WizardPostComposer post={post} channel={channel} onChange={onChange} />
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
