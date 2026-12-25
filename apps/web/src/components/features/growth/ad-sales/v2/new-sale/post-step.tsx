"use client";

import { useState } from "react";
import { forgetOwnPostImports } from "@/hooks/telegram-post-import-poll-coordinator";
import { StepAvatar, StepGroup, StepHint, StepRow, StepSwitch } from "@/components/ui/v2/step-parts";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import type { TelegramChannel } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { renderAdSaleBotPreview } from "../../ad-sale-invite-template";
import type { SalePlacementDraft } from "../../ad-sale-types";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import { saleImportOwner, type useAdSaleSharedPost } from "../../use-ad-sale-shared-post";
import { placementLinkId } from "../../ad-sale-client-link";
import { PostPanel, type SaleBot } from "./bot-post";
import type { CreativeClient } from "./creative-post";
import { heldPost, restorePosts } from "./kept-posts";
import { updatePlacement } from "./placement-settings";
import { dayLabel, type NewSale } from "./shared";

export type PostChoice = "bot" | "ready" | "later";

/** The post of the sale: none at all, one for every placement, or a separate one for each. */
export function PostStep({ sale, post, channels, bot, workspaceId, onCreative }: {
  sale: NewSale; post: ReturnType<typeof useAdSaleSharedPost>; channels: TelegramChannel[]; bot: SaleBot; workspaceId: string; onCreative: () => void;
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
  // The client's link of these placements; a shared post can carry one only when they agree.
  const clientOf = (items: SalePlacementDraft[]): CreativeClient => {
    const ids = new Set(items.map(item => placementLinkId(sale.clientLink, sale.selectedAdvertiserId, item.key)));
    const [linkId] = ids;
    return { advertiserId: sale.selectedAdvertiserId ?? null, linkId: ids.size === 1 ? linkId : undefined, mixed: ids.size > 1 };
  };
  const link = {
    workspaceId, onCreative, leads: sale.leads, linkName: [sale.advertiserContact.trim(), placements[0]?.date].filter(Boolean).join(" ") || t("newSale.leadLinkName"),
    linkChannels: channels.filter(channel => !sale.effectiveChannelIds.includes(channel.id)),
  };
  // A post still on its way was asked for the previous choice and must not replace the new one.
  const dropImports = () => {
    post.botFlow.dropImport();
    if (bot.workspaceId && sale.draftId) forgetOwnPostImports(bot.workspaceId, "single", saleImportOwner(sale.draftId));
  };
  const skip = (checked: boolean) => {
    dropImports();
    if (checked) return setPostMode("none");
    const back = restorePosts(placements);
    setPlacements(back.placements);
    setPostMode(back.separate ? "individual" : "shared");
  };

  return <>
    <StepSwitch label={t("newSale.noPost")} caption={t("newSale.noPostHint")} checked={none} onChange={skip} />
    {!none && past && <div className="pt-3"><StepHint>{t("newSale.postPast")}</StepHint></div>}
    {!none && !past && <>
      {!separate && <PostPanel draft={post.draft} flow={post.botFlow} bot={bot} channel={channelOf(placements[0])} {...link} client={clientOf(placements)}
        onChange={draft => post.updateSharedDraft(draft, true)} />}
      {separate && placements.length === 1 && <SeparatePost key={placements[0].key} client={clientOf([placements[0]])} sale={sale} placement={placements[0]} channel={channelOf(placements[0])} bot={bot} link={link} />}
      {placements.length > 1 && !attached && <div className="pt-3"><StepSwitch label={t("newSale.separatePosts")} checked={separate} onChange={checked => {
        dropImports();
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
              <SeparatePost client={clientOf([item])} sale={sale} placement={item} channel={channel} bot={bot} link={link} /></div>}
          </div>;
        })}
      </StepGroup></div>}
    </>}
  </>;
}

function SeparatePost({ sale, placement, channel, bot, link, client }: { client: CreativeClient; sale: NewSale; placement: SalePlacementDraft; channel?: TelegramChannel; bot: SaleBot;
  link: { workspaceId: string; onCreative: () => void; leads: boolean; linkName: string; linkChannels: TelegramChannel[] } }) {
  const draft = placement.managedPostDraft;
  const setDraft = (next: PlacementManagedPostDraft | null) => updatePlacement(sale, placement.key,
    item => ({ ...item, managedPostDraft: next, telegramPostId: null, inviteLinkUrl: "", writtenPost: undefined }));
  const flow = useTelegramSystemBotPostFlow({
    mode: "single", recoveryKey: sale.draftId ? `${saleImportOwner(sale.draftId)}:${placement.key}` : undefined, ownImport: true, importContext: `Ad sale · ${channel?.title ?? "channel"}`,
    workspaceId: bot.workspaceId, botUsername: bot.username, onImported: next => setDraft(next),
    previewDraft: draft ? renderAdSaleBotPreview(draft, placement.inviteLinkUrl) : null,
  });
  return <PostPanel draft={draft} flow={flow} bot={bot} channel={channel} attached={Boolean(placement.telegramPostId)} {...link} client={client}
    onChange={setDraft} onDetach={() => setDraft(heldPost({ ...placement, telegramPostId: null }))} />;
}
