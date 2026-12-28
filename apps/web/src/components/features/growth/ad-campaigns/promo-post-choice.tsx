"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { PostChoice } from "@/components/features/telegram/post-choice/post-choice";
import { withBotPost, type PostSource, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import { usePostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import type { TelegramChannel, telegramSystemBotApi } from "@/lib/api";
import { extractAutoPrefilledPostTitle } from "@/lib/features/telegram/telegram-post-title";
import type { ReusablePromoPost } from "./promo-invite-template";

const SOURCES: readonly PostSource[] = ["bot", "write", "later"];
/** Leaving a saved post for later would erase it. */
const SAVED_SOURCES: readonly PostSource[] = ["bot", "write"];

/** The post of a promo in the new design, no wider than in the other windows. A wait for the bot ends with the form. */
export function PromoPostChoice({ owner, scope, hadPost, value, rendered, title, channel, connection, connectionLoading, onChange, onBotTitle, below }: {
  /** The promo, or "new". */
  owner: string;
  scope: string;
  /** The promo is saved with a post. */
  hadPost: boolean;
  value: PostValue;
  /** The post with the link an older promo keeps apart from it. */
  rendered: ReusablePromoPost;
  title: string;
  channel?: TelegramChannel;
  connection?: Awaited<ReturnType<typeof telegramSystemBotApi.connection>>;
  connectionLoading: boolean;
  onChange: (update: (current: PostValue) => PostValue) => void;
  /** The name a post brings with it, for a promo that has none. */
  onBotTitle: (title: string) => void;
  below: ReactNode;
}) {
  const connected = connectionLoading ? null : connection?.connected;
  const bot = usePostChoiceBot({
    workspaceId: connection?.currentWorkspaceId, botUsername: connection?.botUsername, connected, context: "Promo", scope: `${scope}:${owner}`, wholeRow: owner,
    onImported: (_owner, draft) => {
      onChange(current => withBotPost(current, draft));
      onBotTitle(extractAutoPrefilledPostTitle(draft.title)?.title ?? draft.title.trim());
    },
  });
  const cancel = useRef(bot.cancel);
  useEffect(() => { cancel.current = bot.cancel; });
  useEffect(() => () => cancel.current(), []);
  const shown: TelegramSystemBotPostDraft = { ...rendered, title: title.trim() || "Promo", plainText: rendered.plainText ?? undefined, formattedHtml: rendered.formattedHtml ?? undefined };
  return <div className="max-w-2xl"><PostChoice owner={owner} bot={bot} sources={hadPost ? SAVED_SOURCES : SOURCES} value={value} onChange={onChange} channel={channel ?? {}} channelId={channel?.id}
    preview={shown} underPreview={value.draft && <SendPostButton connected={connected === true} draft={shown} />} below={<div className="pt-3">{below}</div>} /></div>;
}
