"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/primitives";
import { Button, Modal } from "@/components/ui/v2/primitives";
import type { AdSaleApplyAllChanges } from "../ad-sale-deal-placement-actions";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import type { PlacementEditorProps } from "../ad-sales-sale-detail-editors";
import type { PlacementManagedPostDraft } from "../placement-post/placement-post-composer";
import { useI18n } from "@/providers/i18n-provider";
import { useDealText } from "../../use-deal-text";
import { isUnpaidLeadsDeal } from "../pay-leads-model";
import { ApplyAllView } from "./apply-all-view";
import { DealBotPostView, type DealBot } from "./deal-bot-post-view";
import { DealClientStep } from "./deal-client-step";
import { MoneyStep, PlacementsStep } from "./deal-steps";
import { DealSummary, isOwed } from "./deal-summary";
import { NewPaymentView, PaymentView } from "./payment-views";
import { NestedWindow } from "./nested-window";
import { PlacementView } from "./placement-view";
import { useDealMoney } from "./use-deal-money";
import { useDealOverlaps } from "./use-deal-overlaps";

/** A question about the placements or the money, as in the sale window. */
export type DealPart = "where" | "when" | "price" | "post";
/** What the window shows besides the shared post, which the deal modal itself opens. */
export type DealView = "card" | "who" | DealPart | "bot-post" | "for-all" | "payment-new" | `payment:${string}`;

const parts: readonly string[] = ["where", "when", "price", "post"] satisfies DealPart[];
const isPart = (view: DealView): view is DealPart => parts.includes(view);
/** The screen a nested one belongs to. */
const parentOf = (view: DealView): DealView => view === "bot-post" ? "post" : view === "for-all" ? "when" : view.startsWith("payment") ? "price" : "card";

/**
 * The deal of the v2 design looks like the review of a new sale: a card per question, «Edit» opens that
 * question inside the same window. «Back» returns one screen up, the cross closes the whole deal.
 */
export function DealCardWindow({ overview, sharedPost, placement, bot, onSavePost, onSaveAll, view, onView, onLeaveSubview, dirty, stale, hasNewer, onReload, onClose, children }: {
  overview: DealOverviewProps;
  sharedPost: ReactNode;
  placement: PlacementEditorProps | null;
  bot: DealBot;
  onSavePost: (placementIds: string[], draft: PlacementManagedPostDraft) => Promise<void>;
  onSaveAll: (changes: AdSaleApplyAllChanges) => Promise<void>;
  view: DealView;
  onView: (view: DealView) => void;
  /** Leaves the placement or the shared post. */
  onLeaveSubview: () => void;
  dirty: boolean;
  stale: boolean;
  /** The server sent a deal other than the shown one, possibly with the same content. */
  hasNewer: boolean;
  onReload: () => void;
  onClose: () => void;
  /** Windows over this one. */
  children?: ReactNode;
}) {
  const { t } = useDealText();
  const format = useDealMoney();
  const { sale, saving, error } = overview;
  const [payingFrom, setPayingFrom] = useState<DealView>("card");
  const overlaps = useDealOverlaps(sale, overview.drafts, overview.productsByChannelId);
  const single = sale.placements.length === 1 ? sale.placements[0].id : null;
  const open = (next: DealView) => {
    onView(next);
    // With one placement there is nothing to choose from.
    if (single && isPart(next) && next !== "price") overview.onPlacement(single);
  };
  const inside = sharedPost ?? (placement && isPart(view) && <PlacementView key={placement.placement.id} {...placement} part={view}
    overlap={overlaps.get(placement.placement.id)} onCancel={() => overview.onAction("cancel", placement.placement)} />);
  const payment = overview.payments.find((item) => view === `payment:${item.id}`);
  const root = !inside && view === "card";
  const { t: say } = useI18n();
  const heading = sharedPost ? t("dealCard.sharedPostTitle") : view === "who" || isPart(view) ? say(`newSale.question.${view}`)
    : view === "bot-post" ? t("dealCard.bot.sharedTitle") : view === "for-all" ? t("dealCard.all.title")
      : view === "payment-new" ? t("dealCard.pay.newTitle") : payment && t("dealCard.pay.title");
  // Nothing is typed on the first screen, so it follows the server without asking.
  const follow = root && hasNewer && !dirty && !overview.paymentOpen;
  const reload = useEffectEvent(onReload);
  useEffect(() => { if (follow) reload(); }, [follow]);

  // An opened screen starts from its top; the card comes back to the row it was left at.
  const content = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), cardScroll = useRef(0);
  const screen = sharedPost ? "shared-post" : `${view}:${placement?.placement.id ?? ""}`;
  useLayoutEffect(() => {
    const body = content.current?.parentElement;
    if (!body) return;
    body.scrollTop = root ? cardScroll.current : 0;
    title.current?.focus({ preventScroll: true });
    if (!root) return;
    const keep = () => { cardScroll.current = body.scrollTop; };
    body.addEventListener("scroll", keep, { passive: true });
    return () => body.removeEventListener("scroll", keep);
  }, [root, screen]);

  const back = () => {
    onLeaveSubview();
    if (!sharedPost) onView(placement && (view === "price" || !single) && isPart(view) ? view : view === "payment-new" ? payingFrom : parentOf(view));
  };
  const received = Number(sale.totalPaidAmount || 0), owed = isOwed(overview);
  const newPayment = () => {
    if (!overview.paymentOpen) overview.onTogglePayment();
    setPayingFrom(view);
    onView("payment-new");
  };
  const payLeads = owed && isUnpaidLeadsDeal(sale as unknown as Parameters<typeof isUnpaidLeadsDeal>[0]) ? overview.onPayLeads : undefined;
  const canRecord = Boolean(overview.onCreatePayment) && sale.status !== "CANCELLED" && !overview.freeDeal;
  const pay = owed && (payLeads || canRecord) && <Button className="w-full" onClick={payLeads ?? newPayment}>
    {payLeads ? t("dealCard.pay.leads") : received > 0
      ? t("dealCard.pay.recordLeft", { amount: format(sale.outstandingAmount, sale.settlementCurrency) }) : t("dealCard.pay.record")}
  </Button>;
  const save = <Button className="w-full" loading={saving} onClick={() => void overview.onSave()}>{t("dealCard.save")}</Button>;
  return (
    <Modal open stableHeight loading={saving} onClose={root ? onClose : back}
      title={t(overview.leadFields ? "dealCard.leadsTitle" : "dealCard.title")}
      closeLabel={t(root ? "dealCard.close" : "dealCard.back")}
      headerAction={!root && <button type="button" className="!justify-self-end" aria-label={t("dealCard.closeAll")} onClick={onClose}><X size={20} aria-hidden /></button>}
      footer={view === "who" && !inside ? save : root && (dirty ? <div className="grid gap-2">
        <p role="status" className="text-center text-[13px] text-neutral-500">{t("dealCard.unsaved")}</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onReload}>{t("dealCard.discard")}</Button>{save}
        </div>
      </div> : pay)}>
      {heading && <h3 ref={title} tabIndex={-1} className="mb-3 mt-1 text-2xl font-[640] leading-tight tracking-[-.04em] outline-none">{heading}</h3>}
      {stale && !follow && <div role="status" className="mb-3 rounded-2xl bg-amber-950 p-3.5 text-sm text-amber-300">
        {t("dealCard.stale")}
        <button type="button" onClick={onReload} className="block min-h-11 text-left font-medium underline">{t("dealCard.reload")}</button>
      </div>}
      {error && (root || view === "who" || view === "where") && <p role="alert" className="mb-3 text-sm text-rose-300">{error}</p>}
      {inside}
      {!inside && view === "who" && <DealClientStep key={sale.id} {...overview} />}
      {!inside && view === "price" && <MoneyStep overview={overview} dirty={dirty} onView={onView} onNewPayment={canRecord ? newPayment : undefined} />}
      {!inside && isPart(view) && view !== "price" && <PlacementsStep overview={overview} part={view} bot={bot} onView={onView} />}
      {!inside && view === "bot-post" && <DealBotPostView overview={overview} bot={bot} onSave={onSavePost} />}
      {!inside && view === "for-all" && <ApplyAllView overview={overview} onSave={onSaveAll} />}
      {!inside && payment && <PaymentView key={payment.id} overview={overview} payment={payment} dirty={dirty} />}
      {/* Hidden, not unmounted: a payment typed halfway survives «Back». */}
      {overview.paymentOpen && overview.onCreatePayment && <div hidden={Boolean(inside) || view !== "payment-new"}>
        <NewPaymentView overview={overview} onSubmit={overview.onCreatePayment} /></div>}
      <div ref={content} hidden={!root}><DealSummary {...overview} overlaps={overlaps} onView={open} /></div>
      {children && <NestedWindow>{children}</NestedWindow>}
    </Modal>
  );
}

/** The same window while the deal loads. */
export function DealCardLoading({ onClose }: { onClose: () => void }) {
  const { t } = useDealText();
  return <Modal open stableHeight onClose={onClose} title={t("dealCard.title")} closeLabel={t("dealCard.close")}>
    <div role="status" aria-label={t("dealCard.loading")} className="space-y-3">
      <Skeleton className="mx-auto size-16 rounded-full" />
      <Skeleton className="mx-auto h-5 w-32" />
      <Skeleton className="mx-auto h-10 w-44" />
      <Skeleton className="h-12 w-full rounded-xl" />
      {[0, 1, 2].map((row) => <Skeleton key={row} className="h-14 w-full rounded-xl" />)}
    </div>
  </Modal>;
}
