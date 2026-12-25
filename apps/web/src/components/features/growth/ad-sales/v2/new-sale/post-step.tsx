"use client";

import { Clock, FileText, Link2, Pencil, Send } from "lucide-react";
import { useState } from "react";
import { Button, Select } from "@/components/ui/v2/primitives";
import { StepAvatar, StepChoice, StepField, StepFold, StepGroup, StepHint, StepRow, StepSwitch } from "@/components/ui/v2/step-parts";
import type { TelegramChannel } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { AdSalePostLinkReplacer } from "../../ad-sale-post-link-replacer";
import type { PublishedPostOption, SalePlacementDraft } from "../../ad-sale-types";
import { PlacementPostComposer, type PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import type { useAdSaleSharedPost } from "../../use-ad-sale-shared-post";
import { BotPost, PlacementBotPost, type SaleBot } from "./bot-post";
import { bringPostsBack, putPostsAside } from "./kept-posts";
import { updatePlacement } from "./placement-settings";
import { dayLabel, type NewSale } from "./shared";
import { channelName } from "@/lib/channel-name";

export type PostChoice = "bot" | "write" | "pick" | "link" | "later";
type SharedPost = ReturnType<typeof useAdSaleSharedPost>;

/** What the form already holds, for a restored draft and for the first visit. */
export function postChoiceOf(sale: Pick<NewSale, "placements" | "postMode">): PostChoice {
  if (sale.postMode === "none") return "later";
  if (sale.placements.some(item => item.telegramPostId)) return "pick";
  if (sale.placements.some(item => hasPlacementPostContent(item.managedPostDraft))) return "write";
  // Written posts put aside mean an existing one was being chosen, even if none was picked yet.
  return sale.placements.some(item => item.writtenPost) ? "pick" : "bot";
}

export function PostStep({ sale, post, channels, bot, choice, onChoice }: {
  sale: NewSale; post: SharedPost; channels: TelegramChannel[]; bot: SaleBot; choice: PostChoice; onChoice: (choice: PostChoice) => void;
}) {
  const i18n = useI18n(), { t } = i18n;
  const { placements, setPlacements, setPostMode } = sale;
  const [opened, setOpened] = useState<string | null>(null);
  const separate = sale.postMode === "individual" && (choice === "bot" || choice === "write");
  const past = placements.length > 0 && placements.every(item => `${item.date} ${item.time}` <
    `${channelLocalDateKey(new Date(), item.timezone)} ${channelLocalTime(new Date(), item.timezone)}`) &&
    !placements.some(item => item.writtenPost || hasPlacementPostContent(item.managedPostDraft));
  const name = (placement: SalePlacementDraft) => channelName(channels.find(channel => channel.id === placement.channelId)?.title) || placement.channelId;
  const when = (placement: SalePlacementDraft) => `${dayLabel(i18n, placement.date, channelLocalDateKey(new Date(), placement.timezone))}, ${placement.time}`;

  const choose = (next: PostChoice) => {
    const writing = choice === "bot" || choice === "write";
    onChoice(next);
    if (next === "bot" || next === "write") {
      if (writing) return;
      const back = bringPostsBack(placements);
      setPlacements(back.placements);
      return setPostMode(back.separate ? "individual" : "shared");
    }
    // Only what is on the screen may be sent; the written posts wait aside in case the user returns to them.
    setPlacements(current => putPostsAside(current, writing ? separate : undefined, next !== "later"));
    setPostMode(next === "later" ? "none" : "individual");
  };
  const first = placements[0], firstChannel = channels.find(channel => channel.id === first?.channelId);
  const editor = <PlacementPostComposer channelTitle={channelName(firstChannel?.title)} channelPhotoUrl={firstChannel?.photoUrl} draft={post.draft}
    existingPostId={null} publishedPosts={[]} postsLoading={false} canCreate autoCreate={placements.length > 0} lockToDraft
    onLoadPublishedPosts={() => undefined} onChange={({ draft }) => post.updateSharedDraft(draft ?? null)}
    mediaFooter={post.draft && <AdSalePostLinkReplacer draft={post.draft} label={t("newSale.replaceLinks")}
      onReplace={draft => post.updateSharedDraft(draft, true)} />} />;

  return <>
    {past && <StepHint>{t("newSale.postPast")}</StepHint>}
    <StepChoice label={t("newSale.post")} value={past && (choice === "bot" || choice === "write") ? "pick" : choice} onChange={choose} options={[
      ...(past ? [] : [
        { value: "bot" as const, title: t("newSale.postBot"), caption: t("newSale.postBotHint"), Icon: Send, tone: "sky" as const },
        { value: "write" as const, title: t("newSale.postWrite"), caption: t("newSale.postWriteHint"), Icon: Pencil, tone: "sky" as const }]),
      { value: "pick", title: t("newSale.postPick"), caption: t("newSale.postPickHint"), Icon: FileText, tone: "sky" },
      { value: "link", title: t("newSale.postLink"), caption: t("newSale.postLinkHint"), Icon: Link2, tone: "sky" },
      { value: "later", title: t("newSale.postLater"), caption: t("newSale.postLaterHint"), Icon: Clock }]} />

    {!past && !separate && choice === "bot" && <>
      <BotPost flow={post.botFlow} bot={bot} received={post.draftHasContent} onStart={() => onChoice("bot")} />
      {post.draftHasContent && <StepFold title={t("newSale.openPost")}>{editor}</StepFold>}
    </>}
    {!past && !separate && choice === "write" && <div className="pt-3">{editor}</div>}
    {!past && (choice === "bot" || choice === "write") && placements.length > 1 &&
      <StepSwitch label={t("newSale.separatePosts")} checked={separate} onChange={checked => {
        setPostMode(checked ? "individual" : "shared");
        if (!checked) post.updateSharedDraft(post.draft ?? null);
      }} />}
    {!past && separate && <StepGroup title={t("newSale.postsByPlacement")}>
      {placements.map(item => <div key={item.key}>
        <StepRow avatar={<StepAvatar name={name(item)} url={channels.find(channel => channel.id === item.channelId)?.photoUrl} channel />}
          title={name(item)} caption={`${when(item)} · ${t(hasPlacementPostContent(item.managedPostDraft) ? "newSale.postReady" : "newSale.noPost")}`}
          aria-expanded={opened === item.key} onClick={() => setOpened(opened === item.key ? null : item.key)} />
        {opened === item.key && <SeparatePost sale={sale} placement={item} channel={channels.find(channel => channel.id === item.channelId)} bot={bot} />}
      </div>)}
    </StepGroup>}
    {(choice === "pick" || choice === "link" || past && choice !== "later") && <div className="pt-3">
      {placements.map(item => <ExistingPost key={item.key} sale={sale} placement={item} label={`${name(item)}, ${when(item)}`} link={choice === "link"} />)}
    </div>}
  </>;
}

function SeparatePost({ sale, placement, channel, bot }: { sale: NewSale; placement: SalePlacementDraft; channel?: TelegramChannel; bot: SaleBot }) {
  const { t } = useI18n(), draft = placement.managedPostDraft;
  const setDraft = (next: PlacementManagedPostDraft | null, clearLink = false) => updatePlacement(sale, placement.key,
    item => ({ ...item, managedPostDraft: next, telegramPostId: null, ...(clearLink ? { inviteLinkUrl: "" } : {}) }));
  return <div className="border-b border-neutral-800 pb-4">
    <PlacementBotPost placementKey={placement.key} channel={channel ? channelName(channel.title) : "channel"} bot={bot} draft={draft}
      inviteLinkUrl={placement.inviteLinkUrl} onImported={next => setDraft(next)} />
    <div className="pt-3"><PlacementPostComposer channelTitle={channelName(channel?.title)} channelPhotoUrl={channel?.photoUrl} draft={draft}
      existingPostId={null} publishedPosts={[]} postsLoading={false} canCreate autoCreate lockToDraft onLoadPublishedPosts={() => undefined}
      onChange={({ draft: next }) => setDraft(next ?? null)}
      mediaFooter={draft && <AdSalePostLinkReplacer draft={draft} label={t("newSale.replaceLinks")} onReplace={next => setDraft(next, true)} />} /></div>
  </div>;
}

/** A post that is already in the channel: chosen from the list of that day or by its link. */
function ExistingPost({ sale, placement, label, link }: { sale: NewSale; placement: SalePlacementDraft; label: string; link: boolean }) {
  const { t } = useI18n();
  const [url, setUrl] = useState(""), [missing, setMissing] = useState(false);
  const day = `${placement.channelId}:${placement.date}`;
  const posts = sale.publishedPostsByPlacement[day] ?? [], loading = sale.postsLoadingByPlacement[day] ?? false;
  const attach = (post?: PublishedPostOption | null) => updatePlacement(sale, placement.key, item => ({ ...item, managedPostDraft: null,
    telegramPostId: post?.id ?? null, time: post ? channelLocalTime(post.publishedAt, item.timezone) : item.time }));
  const linked = posts.find(post => post.id === placement.telegramPostId);
  if (link) return <>
    <StepField label={label} hint={(missing || placement.telegramPostId) && <>
      {missing && <span role="alert" className="block text-rose-300">{t("newSale.linkNotFound")}</span>}
      {placement.telegramPostId && <span className="block">{t("newSale.linked", { title: linked?.title ?? "" })}</span>}
    </>}>
      <input type="url" aria-label={`${t("newSale.postLink")}: ${label}`} placeholder={t("newSale.linkPlaceholder")} value={url}
        onChange={event => { setUrl(event.target.value); setMissing(false); }} />
    </StepField>
    <Button variant="secondary" className="mb-4 w-full" loading={loading} disabled={!url.trim()} onClick={async () => {
      const post = await sale.loadPublishedPosts(placement, url.trim());
      setMissing(!post);
      if (post) attach(post);
    }}>{t("newSale.attachPost")}</Button>
  </>;
  return <StepField label={label} plain>
    <Select aria-label={`${t("newSale.postPick")}: ${label}`} value={placement.telegramPostId ?? ""}
      onFocus={() => void sale.loadPublishedPosts(placement)} onChange={event => attach(posts.find(post => post.id === event.target.value))}>
      <option value="">{t("newSale.noPost")}</option>
      {loading && <option value="__loading" disabled>{t("common.loading")}</option>}
      {posts.map(post => <option key={post.id} value={post.id}>{`${channelLocalTime(post.publishedAt, placement.timezone)} · ${post.title}`}</option>)}
    </Select>
  </StepField>;
}
