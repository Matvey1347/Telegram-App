"use client";

import { useState } from "react";
import { StepAvatar, StepGroup, StepHint, StepRow, StepSwitch } from "@/components/ui/v2/step-parts";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import type { TelegramChannel } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { renderAdSaleBotPreview } from "../../ad-sale-invite-template";
import type { SalePlacementDraft } from "../../ad-sale-types";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import type { useAdSaleSharedPost } from "../../use-ad-sale-shared-post";
import { PostPanel, type SaleBot } from "./bot-post";
import { restorePosts } from "./kept-posts";
import { updatePlacement } from "./placement-settings";
import { dayLabel, type NewSale } from "./shared";

export type PostChoice = "bot" | "ready" | "later";

/** The post of the sale: none at all, one for every placement, or a separate one for each. */
export function PostStep({ sale, post, channels, bot, workspaceId }: {
  sale: NewSale; post: ReturnType<typeof useAdSaleSharedPost>; channels: TelegramChannel[]; bot: SaleBot; workspaceId: string;
}) {
  const i18n = useI18n(), { t } = i18n;
  const { placements, setPlacements, postMode, setPostMode } = sale;
  const [opened, setOpened] = useState<string | null>(null);
  const separate = postMode === "individual", none = postMode === "none";
  const attached = placements.some(item => item.telegramPostId);
  // A post cannot go out in the past: only one that is already in the sale is shown.
  const past = placements.length > 0 && placements.every(item => `${item.date} ${item.time}` <
    `${channelLocalDateKey(new Date(), item.timezone)} ${channelLocalTime(new Date(), item.timezone)}`) &&
    !attached && !placements.some(item => hasPlacementPostContent(item.managedPostDraft));
  const channelOf = (placement?: SalePlacementDraft) => channels.find(channel => channel.id === placement?.channelId);
  const link = {
    workspaceId, leads: sale.leads, linkName: [sale.advertiserContact.trim(), placements[0]?.date].filter(Boolean).join(" ") || t("newSale.leadLinkName"),
    linkChannels: channels.filter(channel => !sale.effectiveChannelIds.includes(channel.id)),
  };
  const skip = (checked: boolean) => {
    if (checked) return setPostMode("none");
    const back = restorePosts(placements);
    setPlacements(back.placements);
    setPostMode(back.separate ? "individual" : "shared");
  };

  return <>
    <StepSwitch label={t("newSale.noPost")} caption={t("newSale.noPostHint")} checked={none} onChange={skip} />
    {!none && past && <div className="pt-3"><StepHint>{t("newSale.postPast")}</StepHint></div>}
    {!none && !past && <>
      {!separate && <PostPanel draft={post.draft} flow={post.botFlow} bot={bot} channel={channelOf(placements[0])} {...link}
        onChange={draft => post.updateSharedDraft(draft)} />}
      {separate && placements.length === 1 && <SeparatePost sale={sale} placement={placements[0]} channel={channelOf(placements[0])} bot={bot} link={link} />}
      {placements.length > 1 && !attached && <div className="pt-3"><StepSwitch label={t("newSale.separatePosts")} checked={separate} onChange={checked => {
        setPostMode(checked ? "individual" : "shared");
        if (!checked) post.updateSharedDraft(post.draft ?? null);
      }} /></div>}
      {separate && placements.length > 1 && <div className="pt-3"><StepGroup title={t("newSale.postsByPlacement")}>
        {placements.map(item => {
          const channel = channelOf(item), name = channel?.title ?? item.channelId;
          const state = item.telegramPostId ? "newSale.postExisting" : hasPlacementPostContent(item.managedPostDraft) ? "newSale.postReady" : "newSale.postMissing";
          return <div key={item.key}>
            <StepRow avatar={<StepAvatar name={name} url={channel?.photoUrl} channel />} title={name}
              caption={`${dayLabel(i18n, item.date, channelLocalDateKey(new Date(), item.timezone))}, ${item.time} · ${t(state)}`}
              aria-expanded={opened === item.key} onClick={() => setOpened(opened === item.key ? null : item.key)} />
            {opened === item.key && <div className="border-b border-neutral-800 pb-4">
              <SeparatePost sale={sale} placement={item} channel={channel} bot={bot} link={link} /></div>}
          </div>;
        })}
      </StepGroup></div>}
    </>}
  </>;
}

function SeparatePost({ sale, placement, channel, bot, link }: { sale: NewSale; placement: SalePlacementDraft; channel?: TelegramChannel; bot: SaleBot;
  link: { workspaceId: string; leads: boolean; linkName: string; linkChannels: TelegramChannel[] } }) {
  const draft = placement.managedPostDraft;
  const setDraft = (next: PlacementManagedPostDraft | null) => updatePlacement(sale, placement.key,
    item => ({ ...item, managedPostDraft: next, telegramPostId: null, writtenPost: undefined }));
  const flow = useTelegramSystemBotPostFlow({
    mode: "single", recoveryKey: `ad-sale-placement:${placement.key}`, importContext: `Ad sale · ${channel?.title ?? "channel"}`,
    workspaceId: bot.workspaceId, botUsername: bot.username, onImported: next => setDraft(next),
    previewDraft: draft ? renderAdSaleBotPreview(draft, placement.inviteLinkUrl) : null,
  });
  return <PostPanel draft={draft} flow={flow} bot={bot} channel={channel} attached={Boolean(placement.telegramPostId)} {...link}
    onChange={setDraft} onDetach={() => setDraft(placement.writtenPost?.draft ?? null)} />;
}
