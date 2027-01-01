"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { StatusPill } from "@/components/ui/v2/primitives";
import { Chip, StepAvatar, StepField, StepHint } from "@/components/ui/v2/step-parts";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { toNumber } from "@/lib/features/growth/telegram-ad-sales";
import { useDealText } from "../../use-deal-text";
import { hasLivePlacementPost } from "../ad-placement-lifecycle";
import { AD_DEFAULT_TOP_MINUTES } from "@telegram-system/shared";
import { chosenFormatId, formatLabel } from "../ad-format-choice";
import type { PlacementEditorProps } from "../ad-sales-sale-detail-editors";
import { AskWindow } from "./ask-window";
import { outstandingAmount, placementMoney, receivedMoney } from "./deal-figures";
import type { DealPart } from "./deal-view";
import type { BusyTime } from "./placement-overlap";
import { withDraftTime } from "./placement-draft";
import { PlacementPost } from "./placement-post";
import { placementDateText, useMinuteClock } from "./placement-rows";
import { canCancelPlacement, placementStage, stageTone } from "./placement-stage";
import { placementStateText } from "./sales-list-model";
import { TopChoice } from "./top-choice";
import { useDealMoney } from "./use-deal-money";
import { ViewFooter } from "./view-footer";

/** «Топ пересекается», with what stands there. */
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
export function PlacementView({ part, overlap, adding, onCancel, onPending, ...props }: PlacementEditorProps & {
  part: DealPart; overlap?: BusyTime; adding?: boolean; onCancel: () => Promise<void>; onPending?: (pending: boolean) => void;
}) {
  const { t, locale } = useDealText();
  const format = useDealMoney();
  const now = useMinuteClock(props.sale);
  const { sale, placement, draft, currency, channelName } = props;
  const [confirming, setConfirming] = useState(false);
  const stage = placementStage(placement);
  const paid = (sale.payments ?? []).some((payment) => payment.status !== "VOIDED" &&
    payment.allocations?.some((allocation) => allocation.telegramAdSalePlacementId === placement.id));
  // A payment closes a regular deal, so only a deal paid per lead still waits for a part of the price.
  const { foreign } = receivedMoney((sale.payments ?? []).filter((payment) => payment.status !== "VOIDED"), placement.currency);
  const left = sale.dealKind === "LEADS" ? outstandingAmount({ leads: true, total: toNumber(draft.agreedPrice), received: placementMoney(sale, placement).received, foreign }) : null;
  const livePost = hasLivePlacementPost(placement);
  const cancelHint = t(placement.managedPostId ? "dealCard.placement.cancelWithPost" : "dealCard.placement.cancelHint");
  const soldId = placement.telegramAdProductId;
  const soldFeedId = placement.isPermanentSnapshot ? "feed:permanent" : `feed:${placement.feedDurationHoursSnapshot}`;
  const soldFeed = props.products.find((product) => product.id === soldFeedId);
  const soldProduct = props.products.find((product) => product.id === soldId && product.isActive === false);
  const products = soldProduct
    ? props.products.filter((product) => !product.id.startsWith("feed:") || product.name !== soldProduct.name)
    : soldId && !props.products.some((product) => product.id === soldId) && soldFeed
    ? props.products.map((product) => product.id === soldFeedId ? { ...product, id: soldId } : product)
    : props.products;
  const formats = [{ id: "", name: t("dealCard.placement.noFormat") }, ...products];
  const chosen = chosenFormatId(draft.telegramAdProductId, props.products);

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

    {part === "post" && <PlacementPost {...props} adding={adding} onPending={onPending} />}

    {part === "where" && canCancelPlacement(placement) && <div className="mb-3">
      <button type="button" disabled={paid || livePost} onClick={() => setConfirming(true)}
        className="min-h-11 text-[15px] font-[600] text-rose-300 disabled:opacity-50">{t("dealCard.placement.cancel")}</button>
      <StepHint>{paid ? t("dealCard.placement.cancelPaid") : livePost ? t("dealCard.placement.cancelPosted") : cancelHint}</StepHint>
    </div>}
    {(part === "when" || part === "price") && <ViewFooter error={props.error} loading={props.saving} onClick={() => void props.onSave()}>{t("dealCard.save")}</ViewFooter>}

    <AskWindow open={confirming} title={t("dealCard.placement.cancel")} text={t("dealCard.placement.cancelText", { channel: channelName })}
      hint={cancelHint} onConfirm={onCancel} onClose={() => setConfirming(false)} />
  </>;
}
