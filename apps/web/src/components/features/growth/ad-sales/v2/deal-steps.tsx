"use client";

import { CalendarClock, FileText, Plus, Send } from "lucide-react";
import { useState } from "react";
import { StepGroup, StepIcon, StepRow, StepSwitch } from "@/components/ui/v2/step-parts";
import { useDealText } from "../../use-deal-text";
import { sharesOnePost } from "../ad-sale-deal-placement-actions";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { paymentAccounts, usableExpectedAccount } from "../deal-expected-account";
import { placementsAhead } from "./apply-all-view";
import { placementsWithoutPost, type DealBot } from "./deal-bot-post-view";
import type { DealPart, DealView } from "./deal-view";
import { AccountField } from "./new-sale/price-step";
import { PaymentRows } from "./payment-views";
import { PlacementRows } from "./placement-rows";
import { ViewFooter } from "./view-footer";

/** One question of the sale window asked about every placement of the deal, with what can be done for all at once. */
export function PlacementsStep({ overview, part, bot, onView }: {
  overview: DealOverviewProps; part: DealPart; bot: DealBot; onView: (view: DealView) => void;
}) {
  const { t } = useDealText();
  const { sale, onSharedPost } = overview;
  const [now] = useState(() => Date.now());
  const free = part === "post" && (bot.connected || bot.username) ? placementsWithoutPost(sale, now).length : 0;
  return <>
    {part === "when" && placementsAhead(sale, now).length > 1 && <StepRow avatar={<StepIcon Icon={CalendarClock} tone="sky" />}
      title={t("dealCard.more.all")} onClick={() => onView("for-all")} />}
    {free > 1 && <StepRow avatar={<StepIcon Icon={Send} tone="sky" />} title={t("dealCard.bot.addShared")} onClick={() => onView("bot-post")} />}
    {part === "post" && onSharedPost && sharesOnePost(sale) && <StepRow avatar={<StepIcon Icon={FileText} tone="sky" />}
      title={t("dealCard.all.sharedRow")} caption={t("dealCard.all.sharedRowHint")} onClick={onSharedPost} />}
    <PlacementRows sale={sale} drafts={overview.drafts} freeDeal={overview.freeDeal} channels={overview.channels}
      productsByChannelId={overview.productsByChannelId} onPlacement={overview.onPlacement} />
  </>;
}

/** «Сколько стоит?» of an existing deal: its prices, the money that came and, for whoever may record payments, what to do with it. */
export function MoneyStep({ overview, canPay, dirty, onView, onNewPayment }: {
  overview: DealOverviewProps; canPay: boolean; dirty: boolean; onView: (view: DealView) => void; onNewPayment?: () => void;
}) {
  const { t } = useDealText();
  const { sale, saving } = overview;
  const { expectedAccount } = overview, expectedOn = paymentAccounts(sale, overview.accounts);
  const received = Number(sale.totalPaidAmount || 0) > 0;
  return <>
    {overview.leadFields && <StepGroup><fieldset className="contents" disabled={!canPay}>{overview.leadFields}</fieldset></StepGroup>}
    <PaymentRows overview={overview} onView={canPay ? onView : undefined} />
    {canPay && onNewPayment && <div className="mb-5"><StepRow avatar={<StepIcon Icon={Plus} tone="green" />}
      title={t(received ? "dealCard.pay.another" : "dealCard.pay.record")} onClick={onNewPayment} /></div>}
    {/* Without accounts to choose from, also for a member who may not see them, there is nothing to ask. */}
    {expectedAccount && expectedOn.length > 0 && <StepGroup><AccountField expected accounts={expectedOn}
      value={usableExpectedAccount(sale, expectedOn, expectedAccount.value)?.id ?? ""} onChange={(id) => expectedAccount.onChange(id || null)} /></StepGroup>}
    {sale.placements.length > 0 && <StepGroup title={t("dealCard.summary.prices")}>
      <PlacementRows sale={sale} drafts={overview.drafts} freeDeal={overview.freeDeal} channels={overview.channels}
        productsByChannelId={overview.productsByChannelId} onPlacement={overview.onPlacement} />
    </StepGroup>}
    {overview.onFreeDeal && (canPay || !overview.payments.length) && <StepSwitch label={t("dealCard.finance.free")} checked={overview.freeDeal ?? false} onChange={overview.onFreeDeal}
      caption={t(overview.refundsPaidDeal ? "dealCard.finance.freePaidHint" : "dealCard.finance.freeHint")} />}
    {dirty && <ViewFooter error={overview.error} loading={saving} onClick={() => void overview.onSave()}>{t("dealCard.save")}</ViewFooter>}
  </>;
}
