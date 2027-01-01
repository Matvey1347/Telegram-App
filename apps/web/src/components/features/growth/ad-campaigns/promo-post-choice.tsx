"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { PostChoice } from "@/components/features/telegram/post-choice/post-choice";
import { withPost, withSource, type PostSource, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import { usePostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import type { TelegramChannel, telegramSystemBotApi } from "@/lib/api";
import { extractAutoPrefilledPostTitle } from "@/lib/features/telegram/telegram-post-title";
import { useI18n } from "@/providers/i18n-provider";
import type { ReusablePromoPost } from "./promo-invite-template";

const SOURCES: readonly PostSource[] = ["bot", "write", "later", "none"];
/** Leaving a saved post for later would erase it, and a promo of a bot is never saved without a post. */
const NEEDED_SOURCES: readonly PostSource[] = ["bot", "write"];

/** The post of a promo in the new design, no wider than in the other windows. A wait for the bot ends with the form. */
export function PromoPostChoice({ owner, scope, needed, value, rendered, title, channel, connection, connectionLoading, onChange, onAsk, onBotTitle, below }: {
  /** The promo, or the draft of a new one: another draft never gets its post. */
  owner: string;
  scope: string;
  /** The promo cannot be saved without a post. */
  needed: boolean;
  value: PostValue;
  /** The post with the link an older promo keeps apart from it. */
  rendered: ReusablePromoPost;
  title: string;
  channel?: TelegramChannel;
  connection?: Awaited<ReturnType<typeof telegramSystemBotApi.connection>>;
  connectionLoading: boolean;
  onChange: (update: (current: PostValue) => PostValue) => void;
  /** The bot is asked for the post: the draft must be there when it comes. */
  onAsk: () => void;
  /** The name a post brings with it, for a promo that has none. */
  onBotTitle: (title: string) => void;
  /** Gets what ends the wait for the bot: a change made there is an answer too. */
  below: (stopWaiting: () => void) => ReactNode;
}) {
  const { t } = useI18n();
  const connected = connectionLoading ? null : connection?.connected;
  const bot = usePostChoiceBot({
    workspaceId: connection?.currentWorkspaceId, botUsername: connection?.botUsername, connected, context: "Promo", scope: `${scope}:${owner}`, wholeRow: owner,
    onImported: (_owner, draft) => {
      // Any other answer ends the wait, so the post that comes was asked for last, also before a reload.
      onChange(current => withPost(withSource(current, "bot"), draft));
      onBotTitle(extractAutoPrefilledPostTitle(draft.title)?.title ?? draft.title.trim());
    },
  });
  const askingBot = { ...bot, take: (row: string) => { onAsk(); return bot.take(row); } };
  const cancel = useRef(bot.cancel);
  useEffect(() => { cancel.current = bot.cancel; });
  useEffect(() => () => cancel.current(), []);
  const shown: TelegramSystemBotPostDraft = { ...rendered, title: title.trim() || "Promo", plainText: rendered.plainText ?? undefined, formattedHtml: rendered.formattedHtml ?? undefined };
  return <div className="min-w-0"><PostChoice previewActionsBelow owner={owner} bot={askingBot} sources={needed ? NEEDED_SOURCES : SOURCES} hints={{ none: t("postChoice.promoNoneHint") }} value={bot.waitingFor === owner ? withSource(value, "bot") : value} onChange={onChange} channel={channel ?? {}} channelId={channel?.id}
    preview={shown} underPreview={value.draft && <SendPostButton connected={connected === true} draft={shown} />} below={<div className="pt-3">{below(() => bot.cancel(owner))}</div>} /></div>;
}
