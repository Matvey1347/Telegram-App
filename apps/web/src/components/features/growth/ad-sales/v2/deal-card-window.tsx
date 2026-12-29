"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/primitives";
import { ExitDialog } from "@/components/ui/v2/exit-dialog";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { WorkspaceJobProgress } from "@/components/ui/workspace-job-progress";
import type { AdSaleApplyAllChanges } from "../ad-sale-deal-placement-actions";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import type { PlacementEditorProps } from "../ad-sales-sale-detail-editors";
import type { TelegramAdPlacementPostPlan } from "@telegram-system/shared";
import type { PlacementManagedPostDraft } from "../placement-post/placement-post-composer";
import { useI18n } from "@/providers/i18n-provider";
import { useDealText } from "../../use-deal-text";
import { ApplyAllView } from "./apply-all-view";
import { DealBotPostView, placementsWithoutPost, type DealBot } from "./deal-bot-post-view";
import { DealClientStep } from "./deal-client-step";
import { MoneyStep, PlacementsStep } from "./deal-steps";
import { dealFigures } from "./deal-figures";
import { DealSummary } from "./deal-summary";
import type { DealPart, DealView } from "./deal-view";
import { NewPaymentView, PaymentView } from "./payment-views";
import { NestedWindow } from "./nested-window";
import { PlacementView } from "./placement-view";
import { useMinuteClock } from "./placement-rows";
import { useBackGuard } from "./use-back-guard";
import { useDealAccess, type DealAccess } from "./use-deal-access";
import { useDealOverlaps } from "./use-deal-overlaps";

/** Without a right its action is not offered at all: the server refuses it anyway. */
const allowedOverview = (overview: DealOverviewProps, { pay, remove }: DealAccess): DealOverviewProps => ({ ...overview,
  ...(!pay && { onCreatePayment: undefined, onPayLeads: undefined, onChangeCurrency: undefined, onDeletePayment: undefined,
    kindSwitch: <fieldset className="contents" disabled>{overview.kindSwitch}</fieldset> }),
  ...(!remove && { onDeleteSale: undefined }) });

const parts: readonly string[] = ["where", "when", "price", "post"] satisfies DealPart[];
const isPart = (view: DealView): view is DealPart => parts.includes(view);
/** The screen a nested one belongs to. */
const parentOf = (view: DealView): DealView => view === "bot-post" ? "post" : view === "for-all" ? "when" : view.startsWith("payment") ? "price" : "card";

/**
 * The deal of the v2 design looks like the review of a new sale: a card per question, «Edit» opens that
 * question inside the same window. «Back» returns one screen up, the cross closes the whole deal.
 */
export function DealCardWindow({ overview: given, sharedPost, placement, bot, onSavePost, onSaveAll, view, onView, onLeaveSubview, dirty, stale, hasNewer, onReload, onClose, children }: {
  overview: DealOverviewProps;
  sharedPost: ReactNode;
  placement: PlacementEditorProps | null;
  bot: DealBot;
  onSavePost: (placementIds: string[], draft?: PlacementManagedPostDraft, postPlan?: TelegramAdPlacementPostPlan) => Promise<boolean>;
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
  const access = useDealAccess(given.sale);
  const overview = allowedOverview(given, access);
  const { sale, saving, error } = overview;
  // Something typed on this screen that leaving it would lose.
  const [pending, setPending] = useState(false);
  const [payingFrom, setPayingFrom] = useState<DealView>("card");
  const [botFrom, setBotFrom] = useState<DealView>("post");
  const now = useMinuteClock(sale);
  const figures = dealFigures(overview);
  const overlaps = useDealOverlaps(sale, overview.drafts, overview.productsByChannelId);
  const single = sale.placements.length === 1 ? sale.placements[0].id : null;
  const open = (next: DealView) => {
    onView(next);
    // With one placement there is nothing to choose from.
    if (single && isPart(next) && next !== "price") overview.onPlacement(single);
  };
  const inside = sharedPost ?? (placement && isPart(view) && <PlacementView key={placement.placement.id} {...placement} part={view}
    overlap={overlaps.get(placement.placement.id)} onCancel={() => overview.onAction("cancel", placement.placement)} onPending={setPending} />);
  const payment = overview.payments.find((item) => view === `payment:${item.id}`);
  const root = !inside && view === "card";
  const { t: say } = useI18n();
  const heading = sharedPost ? t("dealCard.sharedPostTitle") : view === "who" || isPart(view) ? say(`newSale.question.${view}`)
    : view === "bot-post" ? say("newSale.question.post") : view === "for-all" ? t("dealCard.all.title")
      : view === "payment-new" ? t("dealCard.pay.newTitle") : payment && t("dealCard.pay.title");
  // Nothing is typed on the first screen, so it follows the server without asking. A payment typed halfway stays.
  const follow = root && hasNewer && !dirty;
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

  const payLeads = figures.owed && figures.leads ? overview.onPayLeads : undefined;
  // Every way out of the deal that does not itself name what is lost goes through `exit`, which asks first.
  const exits = { close: onClose, "pay-leads": payLeads ?? onClose };
  // Leaving the window drops what waits for «Save» or was typed into an unsent payment, post or time for all, so it is
  // asked first. «Back» keeps the payment and the changes of the deal, and asks about what only this screen holds.
  const [asking, setAsking] = useState<"" | "back" | keyof typeof exits>("");
  const [paymentTyped, setPaymentTyped] = useState(false), [postTypedAt, setPostTypedAt] = useState("");
  if (paymentTyped && !overview.paymentOpen) setPaymentTyped(false);
  if (postTypedAt && postTypedAt !== screen) setPostTypedAt("");
  const held = pending || Boolean(postTypedAt), unsaved = dirty || paymentTyped || held;
  const leaving = asking === "back" ? held : Boolean(asking) && unsaved;
  if (asking && !leaving) setAsking("");
  useBackGuard(unsaved, () => setAsking("close"));
  const exit = (by: keyof typeof exits) => unsaved ? setAsking(by) : exits[by]();
  const close = () => exit("close");
  const typingPost = () => { if (sharedPost) setPostTypedAt(screen); };

  const back = () => held ? setAsking("back") : leave();
  const leave = () => {
    setAsking("");
    setPostTypedAt("");
    onLeaveSubview();
    if (!sharedPost) onView(placement && (view === "price" || !single) && isPart(view) ? view : view === "payment-new" ? payingFrom : view === "bot-post" ? botFrom : parentOf(view));
  };
  const newPayment = () => {
    if (!overview.paymentOpen) overview.onTogglePayment();
    setPayingFrom(view);
    onView("payment-new");
  };
  // A new leads deal can receive its first payment even before its total is known.
  const hasReceipt = figures.received > 0 || figures.foreign.length > 0;
  const canRecord = Boolean(overview.onCreatePayment) && sale.status !== "CANCELLED" && !overview.freeDeal &&
    (!hasReceipt || figures.leads && !sale.financeSkipped && figures.total > figures.received);
  const pay = figures.owed && (payLeads || canRecord) && <Button className="w-full" onClick={payLeads ? () => exit("pay-leads") : newPayment}>
    {t(payLeads ? "dealCard.pay.leads" : "dealCard.pay.record")}
  </Button>;
  const save = <Button className="w-full" loading={saving} onClick={() => void overview.onSave()}>{t("dealCard.save")}</Button>;
  // While the job of the sale makes its posts, the server refuses to change the deal.
  const missingPosts = access.edit && !sale.activeJob ? placementsWithoutPost(sale, now) : [];
  const addPost = missingPosts.length > 0 && <Button className="w-full" variant="secondary" onClick={() => {
    if (missingPosts.length === 1) { onView("post"); overview.onPlacement(missingPosts[0].id); return; }
    setBotFrom("card"); onView("bot-post");
  }}>
    {t(missingPosts.length > 1 ? "dealCard.bot.addShared" : "dealCard.bot.addPost")}
  </Button>;
  return (
    <Modal open stableHeight loading={saving} onClose={root ? close : back}
      title={t(overview.leadFields ? "dealCard.leadsTitle" : "dealCard.title")}
      closeLabel={t(root ? "dealCard.close" : "dealCard.back")}
      headerAction={!root && <button type="button" className="!justify-self-end grid size-11 place-items-center -me-3" aria-label={t("dealCard.closeAll")} onClick={close}><X size={20} aria-hidden /></button>}
      footer={view === "who" && !inside ? save : root && (dirty ? <div className="grid gap-2">
        <p role="status" className="text-center text-[13px] text-neutral-500">{t("dealCard.unsaved")}</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onReload}>{t("dealCard.discard")}</Button>{save}
        </div>
      </div> : (pay || addPost) && <div className="grid gap-2">{pay}{addPost}</div>)}>
      {heading && <h3 ref={title} tabIndex={-1} className="mb-3 mt-1 text-2xl font-[640] leading-tight tracking-[-.04em] outline-none">{heading}</h3>}
      {root && sale.activeJob && <WorkspaceJobProgress summary={sale.activeJob} className="mb-3" />}
      {stale && !follow && <div role="status" className="mb-3 rounded-2xl bg-amber-950 p-3.5 text-sm text-amber-300">
        {t("dealCard.stale")}
        <button type="button" onClick={onReload} className="block min-h-11 text-left font-medium underline">{t("dealCard.reload")}</button>
      </div>}
      {error && (root || view === "when" && !inside || view === "who" || view === "where" || view === "post" && !inside) && <p role="alert" className="mb-3 text-sm text-rose-300">{error}</p>}
      <div className="contents" onChangeCapture={typingPost}>
        {inside}
        {!inside && view === "bot-post" && <DealBotPostView overview={overview} bot={bot} onSave={onSavePost} onPending={setPending} />}
      </div>
      {!inside && view === "who" && <DealClientStep key={sale.id} {...overview} />}
      {!inside && view === "price" && <MoneyStep overview={overview} canPay={access.pay} dirty={dirty} onView={onView} onNewPayment={canRecord ? newPayment : undefined} />}
      {!inside && isPart(view) && view !== "price" && <PlacementsStep overview={overview} part={view} onView={(next) => { if (next === "bot-post") setBotFrom("post"); onView(next); }} />}
      {!inside && view === "for-all" && <ApplyAllView overview={overview} onSave={onSaveAll} onPending={setPending} />}
      {!inside && payment && <PaymentView key={payment.id} overview={overview} payment={payment} dirty={dirty} />}
      {/* Hidden, not unmounted: a payment typed halfway survives «Back». */}
      {overview.paymentOpen && overview.onCreatePayment && <div hidden={Boolean(inside) || view !== "payment-new"} onChangeCapture={() => setPaymentTyped(true)}>
        <NewPaymentView overview={overview} onSubmit={overview.onCreatePayment} /></div>}
      <div ref={content} hidden={!root}><DealSummary {...overview} figures={figures} overlaps={overlaps} onView={access.edit ? open : undefined} /></div>
      {children && <NestedWindow>{children}</NestedWindow>}
      <NestedWindow><ExitDialog open={leaving} drafts={false} onSave={() => undefined} onStay={() => setAsking("")} onDiscard={asking === "back" ? leave : exits[asking || "close"]} /></NestedWindow>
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
