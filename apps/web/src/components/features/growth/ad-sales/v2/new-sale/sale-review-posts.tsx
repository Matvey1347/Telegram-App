"use client";

import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import { StepHint } from "@/components/ui/v2/step-parts";
import type { TelegramChannel } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { useI18n } from "@/providers/i18n-provider";
import { renderAdSaleInviteLink } from "../../ad-sale-invite-template";
import type { SalePlacementDraft } from "../../ad-sale-types";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";

export function SaleReviewPosts({ placements, channels, connected, username }: {
  placements: SalePlacementDraft[]; channels: TelegramChannel[]; connected: boolean | null; username: string | null;
}) {
  const { t } = useI18n();
  const posts = placements.filter(item => !item.telegramPostId && hasPlacementPostContent(item.managedPostDraft));
  if (!posts.length || connected === null) return null;
  if (!connected) return <div className="pt-3"><StepHint>{t("postChoice.botNotConnected")}</StepHint>
    {username && <a href={`https://t.me/${encodeURIComponent(username)}?start=connect`} target="_blank" rel="noreferrer" className="nx-btn mt-2 w-full" data-variant="secondary">{t("postChoice.connectBot")}</a>}
  </div>;
  return <div className="grid gap-3 pt-3">{posts.map(item => {
    const draft = { ...renderAdSaleInviteLink(item.managedPostDraft!, item.inviteLinkUrl ?? ""), openLink: undefined };
    const title = channelName(channels.find(channel => channel.id === item.channelId)?.title) || item.channelId;
    return <div key={item.key}>{posts.length > 1 && <p className="mb-1.5 text-sm">{title} · {item.date} {item.time}</p>}
      <SendPostButton key={JSON.stringify(draft)} draft={draft} connected />
    </div>;
  })}</div>;
}
