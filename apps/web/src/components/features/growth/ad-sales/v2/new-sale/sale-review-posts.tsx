"use client";

import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import { BotConnectionHint } from "@/components/features/telegram/post-choice/bot-connection-hint";
import { telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";
import type { TelegramChannel } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { renderAdSaleInviteLink } from "../../ad-sale-invite-template";
import type { SalePlacementDraft } from "../../ad-sale-types";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import { dayLabel } from "./shared";

export function SaleReviewPosts({ placements, channels, connected, username }: {
  placements: SalePlacementDraft[]; channels: TelegramChannel[]; connected: boolean | null; username: string | null;
}) {
  const i18n = useI18n();
  const posts = placements.filter(item => !item.telegramPostId && hasPlacementPostContent(item.managedPostDraft));
  if (!posts.length || connected === null) return null;
  if (!connected) return <BotConnectionHint username={username} />;
  return <div className="grid gap-3 pt-3">{posts.map(item => {
    const draft = { ...renderAdSaleInviteLink(item.managedPostDraft!, item.inviteLinkUrl ?? ""), openLink: undefined };
    const title = channelName(channels.find(channel => channel.id === item.channelId)?.title) || item.channelId;
    const mayDiffer = Boolean((draft.mediaItems?.length || draft.imageUrls.length) && !draft.buttonRows.flat().length && telegramPreviewPlainText(draft.text).length > 1024);
    return <div key={item.key}>{posts.length > 1 && <p className="mb-1.5 text-sm">{title} · {dayLabel(i18n, item.date, channelLocalDateKey(new Date(), item.timezone))} {item.time}</p>}
      {mayDiffer && <p className="mb-2 text-sm text-amber-600">{i18n.t("newSale.previewPremiumCaption")}</p>}
      <SendPostButton key={JSON.stringify(draft)} draft={draft} connected />
    </div>;
  })}</div>;
}
