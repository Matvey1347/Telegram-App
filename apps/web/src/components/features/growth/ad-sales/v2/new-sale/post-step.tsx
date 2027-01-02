"use client";

import { FileText } from "lucide-react";
import { useState } from "react";
import { PostChoice } from "@/components/features/telegram/post-choice/post-choice";
import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import { BotConnectionHint } from "@/components/features/telegram/post-choice/bot-connection-hint";
import { hasPost, titledPost, type PostSource, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";
import type { PostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import { Button } from "@/components/ui/v2/primitives";
import { StepAvatar, StepGroup, StepHint, StepIcon, StepRow, StepSwitch } from "@/components/ui/v2/step-parts";
import type { TelegramChannel } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { promoContainsInviteToken } from "../../../ad-campaigns/promo-invite-template";
import { creativeClient } from "../../ad-sale-client-link";
import { renderAdSaleBotPreview } from "../../ad-sale-invite-template";
import type { SalePlacementDraft } from "../../ad-sale-types";
import { CreativePost } from "./creative-post";
import { updatePlacement } from "./placement-settings";
import { isPostLink, linkAddress, openPostLink, withAllPostLinks } from "./post-link";
import { PostLinkField } from "./post-link-field";
import { ALL_PLACEMENTS, linkedPost, postValue, sharedPost, withoutPublished, withPostValue } from "./sale-post";
import { dayLabel, type NewSale } from "./shared";

const SOURCES: readonly PostSource[] = ["bot", "write", "later", "none"], PAST_SOURCES: readonly PostSource[] = ["later", "none"], LEAD_SOURCES: readonly PostSource[] = ["bot", "write", "creative", "later", "none"];

/** The post of the sale: one for every placement, or a separate one for each. */
export function PostStep({ sale, bot, channels, workspaceId, onEdit }: {
  sale: NewSale; bot: PostChoiceBot; channels: TelegramChannel[]; workspaceId: string; onEdit: () => void;
}) {
  const i18n = useI18n(), { t } = i18n;
  const { placements, setPlacements, postMode, setPostMode, leads } = sale;
  const [opened, setOpened] = useState<string | null>(null);
  const [uploading, setUploading] = useState<Set<string>>(() => new Set());
  const separate = postMode === "individual", attached = placements.some(item => item.telegramPostId);
  // A post cannot go out in the past: only one that is already in the sale is shown.
  const past = placements.length > 0 && placements.every(item => `${item.date} ${item.time}` <
    `${channelLocalDateKey(new Date(), item.timezone)} ${channelLocalTime(new Date(), item.timezone)}`) &&
    !attached && !placements.some(item => hasPost(item.managedPostDraft));
  const channelOf = (placement?: SalePlacementDraft) => channels.find(channel => channel.id === placement?.channelId);
  const choice = (owner: string, items: SalePlacementDraft[], value: PostValue, channel: TelegramChannel | undefined, change: (update: (current: PostValue) => PostValue) => void) => {
    const { draft } = value;
    const client = creativeClient(sale.clientLink, sale.selectedAdvertiserId ?? null, items.map(item => item.key), placements.length, sale.advertiserContact);
    const typed = draft && openPostLink(draft)?.typed?.trim();
    const preview = draft && typed && isPostLink(typed) ? withAllPostLinks(draft, linkAddress(typed)) : draft;
    const mayDiffer = preview && (preview.mediaItems?.length || preview.imageUrls.length) && telegramPreviewPlainText(preview.text).length > 1024;
    const botDraft = preview && { ...renderAdSaleBotPreview(preview, items[0]?.inviteLinkUrl), openLink: undefined };
    return <PostChoice preview={preview ?? undefined} key={owner} owner={owner} bot={bot} sources={leads ? LEAD_SOURCES : SOURCES} value={value} channel={channel ?? {}} workspaceId={workspaceId}
      onChange={update => { onEdit(); change(current => linkedPost(update(current), client)); }}
      onMediaUploading={active => setUploading(current => { const next = new Set(current); if (active) next.add(owner); else next.delete(owner); return next; })}
      underPreview={preview && hasPost(preview) && <div className="pt-3">
        {mayDiffer ? <p className="mb-2 text-sm text-amber-600">{t("newSale.previewPremiumCaption")}</p> : null}
        {bot.connected && botDraft ? <SendPostButton connected draft={botDraft} disabled={uploading.has(owner)} />
          : bot.connected === false && value.source !== "bot" ? <BotConnectionHint username={bot.username} /> : null}
      </div>}
      hints={leads ? { creative: t("newSale.postCreativeHint") } : undefined}
      creatives={leads ? <CreativePost workspaceId={workspaceId} draft={draft}
        client={client}
        onChoose={next => { onEdit(); bot.cancel(owner); change(current => ({ ...current, creativeId: next.promoId, draft: titledPost(next) })); }} /> : undefined}
      below={draft && (leads || promoContainsInviteToken(draft)) && <div className="pt-3"><PostLinkField key={client.advertiserId} draft={draft}
        client={leads ? client : { advertiserId: null }} onChange={(next, link) => {
          onEdit(); bot.cancel(owner);
          if (link && client.advertiserId) {
            const advertiserId = client.advertiserId;
            sale.setClientLink(previous => {
              const urls = { ...(previous?.advertiserId === advertiserId ? previous.urls : {}), [link.id]: link.url };
              const common = { advertiserId, urls, fromPost: true, linkId: link.id, label: link.channelName, own: {}, channelId: previous?.advertiserId === advertiserId ? previous.channelId : undefined };
              if (!separate || placements.length === 1) return common;
              const old = previous?.advertiserId === advertiserId ? previous : { ...common, linkId: "", label: "" };
              return { ...old, urls, fromPost: true, auto: undefined, own: { ...old.own, [owner]: link.id } };
            });
          }
          if (leads && !client.advertiserId && next.creativeLink && !next.openLink) {
            const url = next.creativeLink, manualFor = sale.advertiserContact;
            sale.setClientLink(previous => ({
              advertiserId: "", manualFor, linkId: "", label: "", own: {}, fromPost: true,
              urls: separate && placements.length > 1
                ? { ...(previous?.manualFor === manualFor ? previous.urls : {}), [owner]: url }
                : { "": url },
            }));
          }
          change(current => ({ ...current, draft: titledPost(next) }));
        }} /></div>} />;
  };
  // The sale is written down afterwards: all that is left to say of a placement is whether another service has published its post.
  const pastRow = (item: SalePlacementDraft) => {
    const value = postValue(item);
    return <PostChoice owner={item.key} bot={bot} sources={PAST_SOURCES} value={{ ...value, source: value.source === "none" ? "none" : "later" }} channel={{}}
      onChange={update => {
        onEdit(); bot.cancel();
        if (placements.length > 1) setPostMode("individual");
        updatePlacement(sale, item.key, current => withPostValue(current, update(postValue(current))));
      }} />;
  };
  const row = (item: SalePlacementDraft) => past ? pastRow(item) : item.telegramPostId ? <div className="flex min-h-16 items-center gap-3 py-2.5">
    <StepIcon Icon={FileText} tone="sky" />
    <span className="min-w-0 flex-1 text-[15px] font-[600]">{t("newSale.postExisting")}</span>
    <Button variant="secondary" onClick={() => { onEdit(); updatePlacement(sale, item.key, withoutPublished); }}>{t("newSale.detachPost")}</Button>
  </div> : choice(item.key, [item], postValue(item), channelOf(item), update => updatePlacement(sale, item.key, current => withPostValue(current, update(postValue(current)))));
  const state = (item: SalePlacementDraft) => {
    if (item.telegramPostId) return t("newSale.postExisting");
    const { source, draft } = postValue(item);
    return hasPost(draft) ? t("newSale.postReady") : t(source === "none" ? "postChoice.none" : "postChoice.later");
  };

  return <>
    {past && <StepHint>{t("newSale.postPast")}</StepHint>}
    {!past && !separate && placements.length > 0 && choice(ALL_PLACEMENTS, placements, sharedPost(placements), channelOf(placements[0]), update =>
      setPlacements(current => { const next = update(sharedPost(current)); return current.map(item => withPostValue(item, next)); }))}
    {(separate || past) && placements.length === 1 && row(placements[0])}
    {!past && placements.length > 1 && !attached && <div className="pt-3"><StepSwitch label={t("newSale.separatePosts")} checked={separate} onChange={checked => {
      onEdit();
      // A post still on its way was asked for the previous rows.
      bot.cancel();
      setPostMode(checked ? "individual" : "shared");
      if (!checked) setPlacements(current => current.map(item => withPostValue(item, sharedPost(current))));
    }} /></div>}
    {(separate || past) && placements.length > 1 && <div className="pt-3"><StepGroup title={t("newSale.postsByPlacement")}>
      {placements.map(item => {
        const channel = channelOf(item), name = channelName(channel?.title) || item.channelId;
        return <div key={item.key}>
          <StepRow avatar={<StepAvatar name={name} url={channel?.photoUrl} channel />} title={name}
            caption={`${dayLabel(i18n, item.date, channelLocalDateKey(new Date(), item.timezone))}, ${item.time} · ${state(item)}`}
            aria-expanded={opened === item.key} onClick={() => setOpened(opened === item.key ? null : item.key)} />
          {opened === item.key && <div className="border-b border-neutral-800 pb-4">{row(item)}</div>}
        </div>;
      })}
    </StepGroup></div>}
  </>;
}
