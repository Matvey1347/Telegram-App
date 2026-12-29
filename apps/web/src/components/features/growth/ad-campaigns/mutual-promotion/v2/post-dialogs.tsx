"use client";

import { useState, type ReactNode } from "react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { PostChoice } from "@/components/features/telegram/post-choice/post-choice";
import { hasPost, withSource, type PostSource, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import type { PostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { PromotionPostEntry } from "../../promotion-post-entry";
import { OWN_POST } from "./post-answer";
import { useCopy } from "./wizard-parts";

/** The post written for this promotion instead of the ready promos. */
export type OwnPost = { on: boolean; value: PostValue };
/** "Later" is said about the promos: it is not a kind of an own post. */
const OWN_SOURCES: readonly PostSource[] = ["bot", "write"];

export function OwnPostDialog({ own, channel, bot, onChange, onUse, onClose, owner = OWN_POST }: {
  own: OwnPost; channel?: TelegramChannel; bot: PostChoiceBot;
  owner?: string;
  onChange: (update: (current: PostValue) => PostValue) => void;
  /** The post takes the place of the chosen promos. */
  onUse: () => void;
  onClose: () => void;
}) {
  const { say } = useCopy(), ready = hasPost(own.value.draft);
  const [uploading, setUploading] = useState(false);
  // Only a given post replaces the chosen promos: opening the choice and going back changes nothing.
  return <Modal open stableHeight title={say("Свой пост", "Own post")} onClose={onClose} closeLabel={say("Назад", "Back")}
    footer={<Button className="w-full" disabled={uploading} onClick={() => { if (ready) onUse(); onClose(); }}>{say("Готово", "Done")}</Button>}>
    <PostChoice owner={owner} bot={bot} sources={OWN_SOURCES} channel={channel ?? {}} channelId={channel?.id}
      value={bot.waitingFor === owner ? withSource(own.value, "bot") : own.value} onChange={onChange} onMediaUploading={setUploading}
      underPreview={ready && <SendPostButton connected={bot.connected === true} draft={own.value.draft!} />} />
  </Modal>;
}

export function PostPreviewDialog({ post, channel, connected, onClose }: {
  post: TelegramSystemBotPostDraft; channel?: TelegramChannel; connected: boolean; onClose: () => void;
}) {
  const { say } = useCopy();
  const send: ReactNode = connected && <div className="grid"><SendPostButton connected draft={post} /></div>;
  return <Modal open title={say("Так будет в Telegram", "How it looks in Telegram")} onClose={onClose} closeLabel={say("Назад", "Back")} footer={send}>
    <PromotionPostEntry mode="preview" draft={post} channelTitle={channel?.title ?? ""} channelPhotoUrl={channel?.photoUrl} />
  </Modal>;
}
