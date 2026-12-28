"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { ExternalLink, FileText, Link2, Pencil, Send, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { Select, StatusPill } from "@/components/ui/v2/primitives";
import { Chip, StepAvatar, StepChoice, StepField, StepFold, StepGroup, StepHint } from "@/components/ui/v2/step-parts";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { toNumber } from "@/lib/features/growth/telegram-ad-sales";
import { useDealText } from "../../use-deal-text";
import { AdSalePlacementBotActions } from "../ad-sale-placement-bot-actions";
import { hasLivePlacementPost } from "../ad-placement-lifecycle";
import { PostMetrics } from "../ad-sale-post-metrics";
import { AD_DEFAULT_TOP_MINUTES } from "@telegram-system/shared";
import { chosenFormatId, formatLabel } from "../ad-format-choice";
import type { PlacementEditorProps } from "../ad-sales-sale-detail-editors";
import { PlacementPostComposer } from "../placement-post/placement-post-composer";
import { hasPlacementPostContent } from "../placement-post/placement-post-content";
import { usePlacementPost } from "../use-placement-post";
import { AskWindow } from "./ask-window";
import { outstandingAmount, placementMoney, receivedMoney } from "./deal-figures";
import type { DealPart } from "./deal-view";
import type { BusyTime } from "./placement-overlap";
import { withDraftTime } from "./placement-draft";
import { placementDateText, useMinuteClock } from "./placement-rows";
import { canCancelPlacement, placementStage, stageTone } from "./placement-stage";
import { placementStateText } from "./sales-list-model";
import { TopChoice } from "./top-choice";
import { useDealMoney } from "./use-deal-money";
import { usePending } from "./use-pending";
import { ViewFooter } from "./view-footer";

type Source = "bot" | "write" | "select" | "link";

/** «Топ пересекается» or «Это время уже занято», with what stands there. */
export function OverlapWarning({ overlap, channel, timezone, onMove }: { overlap: BusyTime; channel: string; timezone: string; onMove?: () => void }) {
  const { t, locale } = useDealText();
  return <div role="status" className="mb-3 flex items-center gap-3 rounded-2xl bg-amber-950 px-3.5 py-2.5 text-[13px] text-amber-300">
    <TriangleAlert size={18} aria-hidden className="shrink-0" />
    <p className="min-w-0 flex-1 wrap-anywhere"><b className="block text-[15px] font-[600]">{t(overlap.same ? "dealCard.placement.timeTaken" : "dealCard.placement.overlap")}</b>
      {overlap.carried ? t("dealCard.placement.overlapCarried", { channel, time: placementDateText(overlap.until, timezone, locale) })
        : t("dealCard.placement.overlapWith", { channel, time: placementDateText(overlap.at, timezone, locale), title: overlap.own ? t("dealCard.placement.overlapOwn") : overlap.title })}</p>
    {onMove && <button type="button" onClick={onMove} className="min-h-11 shrink-0 text-[15px] font-[600]">{t("dealCard.placement.move")}</button>}
  </div>;
}

/** One question of the sale window about one placement, over the same drafts and save as the classic editor. */
export function PlacementView({ part, overlap, onCancel, onPending, ...props }: PlacementEditorProps & {
  part: DealPart; overlap?: BusyTime; onCancel: () => Promise<void>; onPending?: (pending: boolean) => void;
}) {
  const { t, locale } = useDealText();
  const format = useDealMoney();
  const post = usePlacementPost(props);
  usePending(post.pending, onPending);
  const now = useMinuteClock(props.sale);
  const { sale, placement, draft, currency, channelName } = props;
  const [source, setSource] = useState<Source | "">("");
  const [confirming, setConfirming] = useState(false);
  const stage = placementStage(placement);
  const paid = (sale.payments ?? []).some((payment) => payment.status !== "VOIDED" &&
    payment.allocations?.some((allocation) => allocation.telegramAdSalePlacementId === placement.id));
  // A payment closes a regular deal, so only a deal paid per lead still waits for a part of the price.
  const { foreign } = receivedMoney((sale.payments ?? []).filter((payment) => payment.status !== "VOIDED"), placement.currency);
  const left = sale.dealKind === "LEADS" ? outstandingAmount({ leads: true, total: toNumber(draft.agreedPrice), received: placementMoney(sale, placement).received, foreign }) : null;
  const livePost = hasLivePlacementPost(placement);
  const cancelHint = t(placement.managedPostId ? "dealCard.placement.cancelWithPost" : "dealCard.placement.cancelHint");
  const formats = [{ id: "", name: t("dealCard.placement.noFormat") }, ...props.products];
  const chosen = chosenFormatId(draft.telegramAdProductId, props.products);

  const choose = (next: Source) => {
    setSource(next);
    if (next === "select" || next === "link") return void post.openPostEditor(next);
    if (next === "bot") return post.waitForBot();
    post.startCreating();
    post.setManagedPostDraft((current) => current ?? { title: t("dealCard.post.title"), text: "", imageUrls: [], buttonRows: [] });
  };
  const save = () => {
    if ((source === "write" || source === "bot") && post.creatingPost && !hasPlacementPostContent(post.managedPostDraft)) return post.setPostError(t("dealCard.post.empty"));
    void post.saveChanges();
  };

  const composer = post.managedPostDraft && <PlacementPostComposer channelTitle={channelName} channelPhotoUrl={props.channelPhotoUrl}
    draft={post.managedPostDraft} publishedPosts={[]} postsLoading={false} canCreate autoCreate={false} lockToDraft
    onLoadPublishedPosts={() => undefined} onChange={(next) => { if (next.draft) post.changeDraft(next.draft); }} />;
  const bot = <div className="grid gap-2 pt-3"><AdSalePlacementBotActions placementKey={placement.id} channelTitle={channelName} workspaceId={props.workspaceId}
    systemBotUsername={props.systemBotUsername} systemBotConnected={props.systemBotConnected} draft={post.managedPostDraft} onImported={post.importDraft} /></div>;
  const sources = <>
    <StepChoice label={t("dealCard.post.options")} value={source as Source} onChange={choose} options={[
      { value: "bot", title: t("dealCard.post.bot"), caption: t("dealCard.post.botHint"), Icon: Send, tone: "sky" },
      { value: "write", title: t("dealCard.post.write"), caption: t("dealCard.post.writeHint"), Icon: Pencil, tone: "sky" },
      { value: "select", title: t("dealCard.post.select"), caption: t("dealCard.post.selectHint"), Icon: FileText, tone: "sky" },
      { value: "link", title: t("dealCard.post.link"), caption: t("dealCard.post.linkHint"), Icon: Link2, tone: "sky" }]} />
    {source === "bot" && <>{bot}{composer && <div className="pt-3">{composer}</div>}</>}
    {source === "write" && <div className="pt-3">{composer}</div>}
    {source === "select" && <div className="pt-3"><StepField label={t("dealCard.post.publishedField")} plain>
      <Select aria-label={t("dealCard.post.publishedField")} searchPlaceholder={t("dealCard.post.search")} value={post.selectedPostId}
        onChange={(event) => { post.setSelectedPostId(event.target.value); post.setPostError(""); }}>
        <option value="">{post.postOptionsLoading ? t("dealCard.post.loading") : t("dealCard.post.choose")}</option>
        {post.postOptions.map((option) => <option key={option.id} value={option.id}>{option.title}</option>)}
      </Select>
    </StepField></div>}
    {source === "link" && <div className="pt-3"><StepField label={t("dealCard.post.linkField")}>
      <input type="url" placeholder={t("dealCard.post.linkPlaceholder")} value={post.postUrl}
        onChange={(event) => { post.setPostUrl(event.target.value); post.setPostError(""); }} />
    </StepField></div>}
  </>;
  const link = "inline-flex min-h-11 items-center gap-1.5 text-[15px] font-medium text-blue-300";
  const shown = withDraftTime(placement, draft);
  return <>
    <header className="mb-4 flex items-center gap-3.5">
      <StepAvatar channel name={channelName} url={props.channelPhotoUrl} />
      <div className="min-w-0 text-[13px] text-neutral-500">
        <h3 className="text-[15px] font-[640] text-neutral-100 wrap-anywhere">{channelName}</h3>
        {stage !== "cancelled" && <p>{placementStateText(shown, now, locale === "ru")}</p>}
        {stage !== "booked" && <StatusPill tone={stageTone[stage]} value={t(`dealCard.placements.${stage}`)} />}
      </div>
    </header>
    {part === "when" && <>
    {overlap && <OverlapWarning overlap={overlap} channel={channelName} timezone={placement.timezone} />}
    <StepField label={t("dealCard.placement.date")} plain>
      <DateInput aria-label={t("dealCard.placement.publicationDate")} value={draft.date}
        triggerLabel={t("dealCard.placement.pickDate", { label: t("dealCard.placement.publicationDate") })}
        onChange={(event) => props.onChange({ date: event.target.value })} />
    </StepField>
    <StepField label={t("dealCard.placement.time")}>
      <TimeInput aria-label={t("dealCard.placement.time")} placeholder={t("dealCard.placement.timePlaceholder")} value={draft.time}
        onChange={(event) => props.onChange({ time: event.target.value })} />
    </StepField>
    {canCancelPlacement(placement) ? <div className="mb-2.5">
      <div role="group" aria-label={t("dealCard.placement.format")} className="nx-chips">
        {formats.map((product) => <Chip key={product.id} on={product.id === chosen} onClick={() => props.onChange({ telegramAdProductId: product.id })}>
          {adProductLabel(product.id && product.id === chosen ? formatLabel(product.name, draft.topDurationMinutes) : product.name, locale === "ru")}</Chip>)}
      </div>
      {chosen && <TopChoice minutes={draft.topDurationMinutes ?? props.products.find((product) => product.id === chosen)?.topDurationMinutes ?? AD_DEFAULT_TOP_MINUTES}
        onChange={(topDurationMinutes) => props.onChange({ topDurationMinutes })} />}
    </div> : <StepHint>{t("dealCard.placement.formatFixed")}</StepHint>}
    </>}
    {part === "price" && <>
    <StepField label={t("dealCard.placement.price", { currency: currencyLabel(currency) })}
      hint={Number(placement.recommendedPrice) > 0 && t("dealCard.placement.fullPrice", { amount: format(placement.recommendedPrice, placement.currency) })}>
      <CurrencyAmountInput currency={currency} inputMode="decimal" aria-label={t("dealCard.placement.price", { currency: currencyLabel(currency) })} value={draft.agreedPrice}
        onChange={(event) => props.onChange({ agreedPrice: event.target.value })} />
    </StepField>
    {paid && left !== null && left > 0 && <p className="mb-2.5 flex justify-between gap-3 text-[15px]">
      <span className="text-neutral-500">{t("dealCard.placement.left")}</span><b className="font-[600] tabular-nums">{format(left, placement.currency)}</b></p>}
    </>}

    {part === "post" && <StepGroup>
      {post.hasLinkedPost ? <>
        <div className="rounded-2xl border border-neutral-800 px-4 py-2.5">
          <p className="text-[15px] font-[600] wrap-anywhere">{placement.managedPost?.title || t(draft.telegramPostId ? "dealCard.post.published" : "dealCard.post.managed")}</p>
          {placement.telegramPost && <PostMetrics className="mt-1" views={placement.telegramPost.viewsCount} reactions={placement.telegramPost.reactionsCount}
            comments={placement.telegramPost.commentsCount} forwards={placement.telegramPost.forwardsCount} />}
          <div className="flex flex-wrap gap-x-5">
            {post.systemPostUrl && <a href={post.systemPostUrl} className={link}>{t("dealCard.post.openSystem")}<ExternalLink size={14} aria-hidden /></a>}
            {!placement.deletedAt && post.telegramPostUrl && <a href={post.telegramPostUrl} target="_blank" rel="noreferrer" className={link}>
              {t("dealCard.post.openTelegram")}<ExternalLink size={14} aria-hidden /></a>}
          </div>
        </div>
        {placement.managedPost && source === "" && <><StepFold title={t("dealCard.post.openEdit")}>{composer}</StepFold>{bot}</>}
        <StepFold title={t("dealCard.post.change")}>{sources}</StepFold>
      </> : sources}
      {post.postError && <p role="alert" className="mt-2 text-sm text-rose-300">{post.postError}</p>}
    </StepGroup>}

    {part === "where" && canCancelPlacement(placement) && <div className="mb-3">
      <button type="button" disabled={paid || livePost} onClick={() => setConfirming(true)}
        className="min-h-11 text-[15px] font-[600] text-rose-300 disabled:opacity-50">{t("dealCard.placement.cancel")}</button>
      <StepHint>{paid ? t("dealCard.placement.cancelPaid") : livePost ? t("dealCard.placement.cancelPosted") : cancelHint}</StepHint>
    </div>}
    {part !== "where" && <ViewFooter error={props.error} loading={props.saving || post.postSaving} onClick={save}>{t("dealCard.save")}</ViewFooter>}

    <AskWindow open={confirming} title={t("dealCard.placement.cancel")} text={t("dealCard.placement.cancelText", { channel: channelName })}
      hint={cancelHint} onConfirm={onCancel} onClose={() => setConfirming(false)} />
  </>;
}
