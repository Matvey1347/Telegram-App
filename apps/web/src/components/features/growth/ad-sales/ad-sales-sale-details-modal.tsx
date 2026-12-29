"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { DealKindSwitch, DealLeadFields, pricingDraft, useDealPricing, useRememberedLeadPrice } from "./deal-pricing";
import { useModalAction } from "@/hooks/use-modal-action";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TelegramAdPlacementPostPlan, TelegramAdProduct, TelegramAdSale, TelegramAdvertiser } from "@telegram-system/shared";
import { useDealText } from "../use-deal-text";
import { canonicalTelegramUsername } from "../crm/crm-client-field";
import { savedBuyer } from "./ad-sale-buyer";
import { adFormatRequest, pickFormat, placementFormatId, withEveryFeed } from "./ad-format-choice";
import { type SaleActionKey } from "./sale-status-actions";
import { Modal, ModalBackButton } from "@/components/ui/primitives";
import type { Account, TelegramChannel } from "@/lib/api";
import { currenciesApi } from "@/lib/api";
import { channelLocalDateKey, channelLocalTime, isValidZonedDateTimeInput, toNumber, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { AdSaleSharedPostEditor } from "./ad-sale-shared-post-editor";
import type { AdSaleApplyAllChanges } from "./ad-sale-deal-placement-actions";
import type { RegisterPaymentPayload } from "./register-payment-form";
import type { DealCurrencyChange } from "./deal-finance-transaction";
import { DealFinanceTransactionDeleteModal } from "./deal-finance-transaction-delete-modal";
import { adSaleClientName } from "./ad-sale-placement-value";
import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";
import { PlacementEditor, type PaymentDraft, type PlacementDraft, type PlacementEditorProps, type PlacementPostOption } from "./ad-sales-sale-detail-editors";
import { resolvePaymentTime } from "./payment-time";
import { ReceiptNotSent } from "./pending-receipt";
import { fitsMoneyColumn, sent } from "@/lib/features/growth/payment-money";
import { allocationsExceedAmount, finerThanMoneyColumn, firstOverbookedPlacement, followPaymentAmount, priceBelowAllocations } from "./payment-reallocation";
import { DealDetailsSkeleton, DealOverview, type DealOverviewProps } from "./ad-sales-deal-overview";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { channelName } from "@/lib/channel-name";
import { DealCardLoading, DealCardWindow } from "./v2/deal-card-window";
import type { DealView } from "./v2/deal-view";
import { canCancelPlacement } from "./v2/placement-stage";
import { withSharedTime } from "./v2/placement-draft";

const AMOUNT_PATTERN = /^(\d+(\.\d*)?|\.\d+)$/;

type SaveDraft = {
  pricing?: import("@/lib/features/growth/telegram-ad-sales-api").DealPricing;
  placements: Array<{
    id: string;
    expectedUpdatedAt?: string;
    scheduledAt: string;
    timezone: string;
    agreedPrice: number;
    recommendedPrice: number;
    minimumPrice: number;
    currency: string;
    manualPriceReason: string | null;
    telegramAdProductId?: string | null;
    topDurationMinutes?: number;
    feedDurationHours?: number | null;
    isPermanent?: boolean;
    managedPostDraft?: PlacementManagedPostDraft;
    postAttachment?: { telegramPostUrl?: string; telegramPostId?: string };
    postPlan?: TelegramAdPlacementPostPlan;
  }>;
  payments: Array<{
    id: string;
    expectedUpdatedAt?: string;
    accountId: string;
    amount: number;
    currency: string;
    paidAt: string;
    notes: string | null;
    allocations: Array<{ placementId: string; amount: number }>;
  }>;
  origin: TelegramAdSale["origin"];
  sellerMemberId: string | null;
  buyerContact: string;
  returnType: NonNullable<TelegramAdSale["returnType"]>;
  returnComment: string | null;
  freeDeal?: boolean;
  /** Where the money of an unpaid deal is expected. */
  expectedAccountId?: string | null;
  advertiserId: string | null;
  /** The client chosen from the base: named as there, not by the contact. */
  client?: { name: string; telegram: string | null };
};

type SaleDetailsModalProps = {
  sale: TelegramAdSale | null;
  open: boolean;
  loading?: boolean;
  onClose: () => void;
  accounts: Account[];
  channels: TelegramChannel[];
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  settings: Awaited<ReturnType<typeof currenciesApi.getSettings>> | undefined;
  rates: Awaited<ReturnType<typeof currenciesApi.listRates>> | undefined;
  onSave: (sale: TelegramAdSale, draft: SaveDraft) => Promise<void>;
  onAction: (
    sale: TelegramAdSale,
    action: SaleActionKey,
    placement?: TelegramAdSale["placements"][number],
  ) => Promise<void>;
  onLoadPlacementPosts?: (
    placement: TelegramAdSale["placements"][number],
  ) => Promise<PlacementPostOption[]>;
  onUpdateSharedPost?: (
    sale: TelegramAdSale,
    draft: PlacementManagedPostDraft,
  ) => Promise<void>;
  onRecreateSharedPostViaBot?: (sale: TelegramAdSale) => Promise<void>;
  onDeletePayment?: (
    sale: TelegramAdSale,
    paymentId: string,
    options: { clearDealAmount: boolean; expectedUpdatedAt?: string },
  ) => Promise<void>;
  onCreatePayment?: (
    sale: TelegramAdSale,
    payload: RegisterPaymentPayload,
  ) => Promise<void>;
  onChangeCurrency?: (sale: TelegramAdSale, payload: DealCurrencyChange) => Promise<void>;
  onPayLeads?: () => void;
  onDeleteSale?: (sale: TelegramAdSale) => Promise<void>;
  onSearchAdvertisers?: (query: string) => Promise<import("@telegram-system/shared").TelegramAdvertiser[]>;
  /** Last price per lead this client paid; prefills the price when the deal becomes a leads deal. */
  onLoadLeadPrice?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }>;
  systemBotConnected?: boolean;
  systemBotUsername?: string | null;
  systemBotWorkspaceId?: string | null;
  workspaceTimezone?: string;
};

/** A save that stored the new format of a placement and nothing after it; the message says so. */
export class SavedInPartError extends Error {
  constructor(message: string, readonly placementId: string) { super(message); }
}

export function SaleDetailsModal(props: SaleDetailsModalProps) {
  const { t } = useDealText();
  const v2 = useIsV2();
  if (!props.open) return null;
  if (!props.sale) return v2 ? <DealCardLoading onClose={props.onClose} /> : (
    <Modal open onClose={props.onClose} title={t("dealCard.title")} size="xl">
      <DealDetailsSkeleton />
    </Modal>
  );
  return <LoadedSaleDetailsModal key={props.sale.id} {...props} sale={props.sale} />;
}

function saleRevision(sale: TelegramAdSale) {
  return JSON.stringify([
    sale.updatedAt,
    sale.placements.map(({ id, updatedAt, status }) => [id, updatedAt, status]),
    (sale.payments ?? []).map(({ id, updatedAt, status }) => [id, updatedAt, status]),
  ]);
}

function LoadedSaleDetailsModal(props: SaleDetailsModalProps & { sale: TelegramAdSale }) {
  const { t } = useDealText();
  const v2 = useIsV2();
  // Hold the exact revision the operator began editing. Background query
  // refreshes must not overwrite the draft or silently advance its version.
  const [sourceSale, setSourceSale] = useState(props.sale);
  const [sourceTimezone, setSourceTimezone] = useState(props.workspaceTimezone);
  const stale = saleRevision(sourceSale) !== saleRevision(props.sale);
  const { pending: saving, run } = useModalAction();
  const [recordingPayment, setRecordingPayment] = useState(false);
  const showStale = stale && !saving && !recordingPayment;
  // The newest props, also for code that waited for the server. Written before the window's own effects run.
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const [resets, setResets] = useState(0);
  const reload = () => {
    setSourceSale(latest.current.sale);
    setSourceTimezone(latest.current.workspaceTimezone);
    // The v2 card keeps a payment typed halfway: only sending it or leaving the deal ends it.
    if (!v2) setPaymentOpen(false);
    setResets((count) => count + 1);
  };
  /** Placement whose format a failed save has stored, and the drafts to keep over the fresh deal. */
  const [savedInPart, setSavedInPart] = useState("");
  const kept = useRef<{ placements: PlacementDraft[]; payments: PaymentDraft[] } | null>(null);
  /** After a finished action the classic card closes; the v2 one shows the fresh deal. */
  const finish = () => v2 ? reload() : props.onClose();

  const [placements, setPlacements] = useState<PlacementDraft[]>([]);
  const [payments, setPayments] = useState<PaymentDraft[]>([]);
  // Payments whose allocations the user edited by hand; their allocations no longer follow the amount.
  const [explicitAllocationIds, setExplicitAllocationIds] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const productsByChannelId = useMemo(() => !v2 ? props.productsByChannelId : withEveryFeed(props.productsByChannelId, () => props.sale?.settlementCurrency ?? "",
    props.sale?.placements.map((placement) => placement.telegramChannelId)), [props.productsByChannelId, props.sale, v2]);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [origin, setOrigin] = useState<TelegramAdSale["origin"]>("DIRECT");
  const [sellerMemberId, setSellerMemberId] = useState("");
  const [returnType, setReturnType] = useState<SaveDraft["returnType"]>("UNSPECIFIED");
  const [returnComment, setReturnComment] = useState("");
  // Explicit owner choice: the whole deal is free (all prices and payments become 0).
  const [priceDraft, setPriceDraft] = useState(() => pricingDraft(sourceSale));
  const pricing = useDealPricing(sourceSale, priceDraft);
  const [freeDeal, setFreeDeal] = useState(false);
  const [expectedAccountId, setExpectedAccountId] = useState<string | null>(null);
  const [buyerContact, setBuyerContact] = useState("");
  const [selectedAdvertiserId, setSelectedAdvertiserId] = useState<string | null>(null);
  const [pickedClient, setPickedClient] = useState<TelegramAdvertiser | null>(null);
  useRememberedLeadPrice({
    draft: priceDraft,
    setDraft: setPriceDraft,
    advertiserId: selectedAdvertiserId ?? sourceSale.advertiserId,
    currency: sourceSale.settlementCurrency,
    load: props.onLoadLeadPrice,
  });
  const [error, setError] = useState("");
  const [initializedSaleId, setInitializedSaleId] = useState<string | null>(
    null,
  );
  const [sharedPostOpen, setSharedPostOpen] = useState(false);
  const [view, setView] = useState<DealView>("card");
  const [paymentToDelete, setPaymentToDelete] = useState<string | null>(null);

  useEffect(() => {
    const saved = props.sale.placements.find((item) => item.id === savedInPart);
    const draft = placements.find((item) => item.id === savedInPart);
    // Goes on from the fresh deal once it holds the stored format, so a retry sends only what is left.
    if (!saved || !draft || !stale || placementFormatId(saved) !== draft.telegramAdProductId || saved.topDurationMinutesSnapshot !== draft.topDurationMinutes) return;
    // What moved meanwhile was saved earlier by the same request or by somebody else: the fresh values win.
    const unsaved = (id: string, now: { id: string; updatedAt?: string }[], before: { id: string; updatedAt?: string }[]) =>
      now.some((item) => item.id === id && item.updatedAt === before.find((old) => old.id === id)?.updatedAt);
    kept.current = {
      placements: placements.filter(({ id }) => id === savedInPart || unsaved(id, props.sale.placements, sourceSale.placements)),
      payments: payments.filter(({ id }) => unsaved(id, props.sale.payments ?? [], sourceSale.payments ?? [])),
    };
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSavedInPart("");
    setSourceSale(props.sale);
  }, [savedInPart, props.sale, stale, placements, payments, sourceSale]);

  useEffect(() => {
    const drafts = kept.current;
    kept.current = null;
    // Initialize the form after the selected deal has loaded.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrigin(sourceSale.origin);
    setSellerMemberId(
      sourceSale.sellerMemberId ?? sourceSale.assignedMemberId ?? "",
    );
    setBuyerContact(savedBuyer(sourceSale, v2));
    setSelectedAdvertiserId(sourceSale.advertiserId);
    setPickedClient(null);
    setReturnType(sourceSale.returnType ?? "UNSPECIFIED");
    setReturnComment(sourceSale.returnComment ?? "");
    if (!drafts) {
      setPriceDraft(pricingDraft(sourceSale));
      setFreeDeal(false);
      setExpectedAccountId(sourceSale.expectedAccountId ?? null);
      setSelectedId(null);
      setSharedPostOpen(false);
      setView("card");
      setPaymentToDelete(null);
      setExplicitAllocationIds(new Set());
      setError("");
      setSavedInPart("");
    }
    setPlacements(
      sourceSale.placements.map((p) => drafts?.placements.find((item) => item.id === p.id) ?? ({
        id: p.id,
        date: channelLocalDateKey(p.scheduledAt, p.timezone),
        time: channelLocalTime(p.scheduledAt, p.timezone),
        timezone: p.timezone,
        agreedPrice: p.agreedPrice,
        recommendedPrice: p.recommendedPrice,
        minimumPrice: p.minimumPrice,
        manualPriceReason: p.manualPriceReason ?? "",
        telegramAdProductId: placementFormatId(p),
        topDurationMinutes: p.topDurationMinutesSnapshot,
        managedPostId: p.managedPostId ?? "",
        telegramPostId: p.telegramPostId ?? "",
      })),
    );
    const paymentTimezone = sourceTimezone ?? sourceSale.placements[0]?.timezone ?? "UTC";
    setPayments(
      (sourceSale.payments ?? [])
        .filter((p) => p.status !== "VOIDED")
        .map((p) => drafts?.payments.find((item) => item.id === p.id) ?? ({
          id: p.id,
          accountId: p.accountId,
          amount: p.amount,
          currency: p.currency,
          paidDate: channelLocalDateKey(p.paidAt, paymentTimezone),
          paidTime: channelLocalTime(p.paidAt, paymentTimezone),
          allocations: p.allocations?.map((allocation) => ({ placementId: allocation.telegramAdSalePlacementId, amount: allocation.amount })) ?? [],
          notes: p.notes ?? "",
        })),
    );
    setInitializedSaleId(sourceSale.id);
  }, [sourceSale, sourceTimezone, resets, v2]);
  if (initializedSaleId !== sourceSale.id) {
    return v2 ? <DealCardLoading onClose={props.onClose} /> : (
      <Modal open={props.open} onClose={props.onClose} title={t("dealCard.title")} size="xl">
        <DealDetailsSkeleton />
      </Modal>
    );
  }
  const sale = sourceSale;
  const placement = sale.placements.find((p) => p.id === selectedId);
  const draft = placements.find((p) => p.id === selectedId);
  const currency = sale.settlementCurrency;
  // Cash dates remain independent from the placement schedule, including after rescheduling.
  const paymentTimezone = sourceTimezone ?? sale.placements[0]?.timezone ?? "UTC";
  const channels = new Map(props.channels.map((c) => [c.id, v2 ? { ...c, title: channelName(c.title) } : c]));
  // Allocations follow a valid positive amount (and drafted prices) until edited by hand.
  // Blank or malformed amounts keep the current split, so the save is rejected rather than zeroing cash.
  const followAllocations = (id: string, amount: string, paymentDrafts: PaymentDraft[], placementDrafts: PlacementDraft[]) =>
    explicitAllocationIds.has(id) || !AMOUNT_PATTERN.test(amount.trim()) || Number(amount) <= 0 || Number(amount) >= 1e15
      ? null
      : followPaymentAmount(sale, id, amount.trim(), { payments: paymentDrafts, agreedPrices: new Map(placementDrafts.map((p) => [p.id, p.agreedPrice])) });
  const changePlacement = (change: Partial<PlacementDraft>) => {
    const patch = placement && change.telegramAdProductId !== undefined
      ? { ...change, telegramAdProductId: pickFormat(placement, change.telegramAdProductId, productsByChannelId[placement.telegramChannelId] ?? []) } : change;
    const nextPlacements = placements.map((p) => (p.id === selectedId ? { ...p, ...patch } : p));
    setPlacements(nextPlacements);
    if (patch.agreedPrice === undefined) return;
    // Re-split, one at a time, only payments whose amount was actually changed; others keep their shares.
    setPayments((items) => items.reduce<PaymentDraft[]>((next, p, index) => {
      const original = sale.payments?.find((item) => item.id === p.id);
      const followed = original && toNumber(original.amount) !== toNumber(p.amount)
        ? followAllocations(p.id, p.amount, [...next, ...items.slice(index)], nextPlacements)
        : null;
      return [...next, followed ? { ...p, allocations: followed } : p];
    }, []));
  };
  const changePayment = (id: string, patch: Partial<PaymentDraft>) => {
    if (patch.allocations) setExplicitAllocationIds((ids) => new Set(ids).add(id));
    const followed = patch.amount !== undefined && !patch.allocations
      ? followAllocations(id, patch.amount, payments, placements)
      : null;
    setPayments((items) =>
      items.map((p) => (p.id === id ? { ...p, ...patch, ...(followed ? { allocations: followed } : {}) } : p)),
    );
  };

  const applyChangesToAllPlacements = (changes: AdSaleApplyAllChanges) => {
    try {
      const nextPlacements = placements.map((placementDraft) => {
        if (changes.placementIds && !changes.placementIds.includes(placementDraft.id)) return placementDraft;
        const placement = sale.placements.find(
          (item) => item.id === placementDraft.id,
        );
        const product =
          placement && changes.formatName
            ? productsByChannelId[placement.telegramChannelId]?.find(
                (candidate) => candidate.name === changes.formatName,
              )
            : undefined;
        const soldProduct = placement && props.productsByChannelId[placement.telegramChannelId]?.find(
          (candidate) => candidate.id === placement.telegramAdProductId,
        );
        if (changes.formatName && !product) {
          throw new Error(t("dealCard.error.formatUnavailable", { format: changes.formatName }));
        }
        return {
          ...(changes.timezone ? withSharedTime(placementDraft, changes, changes.timezone) : {
            ...placementDraft,
            ...(changes.date !== undefined ? { date: changes.date } : {}),
            ...(changes.time !== undefined ? { time: changes.time } : {}),
          }),
          // What is already out keeps the format it was sold in.
          ...(product && placement && canCancelPlacement(placement)
            ? { telegramAdProductId: soldProduct?.name === changes.formatName ? placementFormatId(placement) : pickFormat(placement, product.id, productsByChannelId[placement.telegramChannelId] ?? []) } : {}),
          ...(changes.topMinutes && placement && canCancelPlacement(placement) ? { topDurationMinutes: changes.topMinutes } : {}),
        };
      });
      setPlacements(nextPlacements);
      setError("");
      return nextPlacements;
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("dealCard.error.apply"),
      );
    }
  };

  const refundsPaidDeal = freeDeal && payments.some((p) => toNumber(sale.payments?.find((o) => o.id === p.id)?.amount) > 0);
  // Free deal: every price and payment is saved as 0 and the payment shares are cleared; nothing is converted.
  const savedPayments = freeDeal ? payments.map((p) => ({ ...p, amount: "0", allocations: [] })) : payments;

  const placementChanged = (placementDraft: PlacementDraft) => {
      const original = sale.placements.find((item) => item.id === placementDraft.id);
      return !original ||
        placementDraft.date !== channelLocalDateKey(original.scheduledAt, original.timezone) ||
        placementDraft.time !== channelLocalTime(original.scheduledAt, original.timezone) ||
        placementDraft.telegramAdProductId !== placementFormatId(original) ||
        placementDraft.topDurationMinutes !== original.topDurationMinutesSnapshot ||
        toNumber(placementDraft.agreedPrice) !== toNumber(original.agreedPrice);
  };
  const paymentChanged = (payment: PaymentDraft) => {
      const original = sale.payments?.find((item) => item.id === payment.id);
      return !original || payment.accountId !== original.accountId ||
        toNumber(payment.amount) !== toNumber(original.amount) ||
        payment.currency !== original.currency ||
        !equalPaymentAllocations(payment, original) ||
        payment.paidDate !== channelLocalDateKey(original.paidAt, paymentTimezone) ||
        payment.paidTime !== channelLocalTime(original.paidAt, paymentTimezone) ||
        payment.notes !== (original.notes ?? "");
  };
  const clientChanged = selectedAdvertiserId !== sale.advertiserId || buyerContact !== savedBuyer(sale, v2);
  // Only the v2 card asks: it shows «Save» on the first screen once something typed waits for it.
  const dirty = v2 && (freeDeal || expectedAccountId !== (sale.expectedAccountId ?? null) || Boolean(pricing.pricing || pricing.error) || origin !== sale.origin ||
    sellerMemberId !== (sale.sellerMemberId ?? sale.assignedMemberId ?? "") || clientChanged || placements.some(placementChanged) || payments.some(paymentChanged));

  const picked = pickedClient && pickedClient.id === selectedAdvertiserId && pickedClient.id !== sale.advertiserId ? pickedClient : null;
  // The v2 client step takes a username without "@", as the sale window does.
  const newUsername = v2 && !selectedAdvertiserId && buyerContact !== savedBuyer(sale, v2) ? canonicalTelegramUsername(buyerContact) : "";

  // The v2 card stays open after an action and shows the fresh deal, which would drop what was typed.
  const requireNoDraft = () => { if (dirty) throw new Error(t("dealCard.error.unsaved")); };
  /** The shared post is written past the deal's own save, so the v2 card checks the same things here. */
  const requireFreshDeal = () => {
    if (v2 && stale) throw new Error(t("dealCard.error.staleSave"));
    requireNoDraft();
  };

  /** Resolves to false when nothing was saved, so that the screen keeps what it holds. */
  const save = async (
    placementId?: string | string[],
    managedPostDraft?: PlacementManagedPostDraft,
    postAttachment?: { telegramPostUrl?: string; telegramPostId?: string },
    drafts = placements,
    postPlan?: TelegramAdPlacementPostPlan,
  ) => {
    const savedPlacements = freeDeal ? drafts.map((p) => ({ ...p, agreedPrice: "0" })) : drafts;
    const receivesPost = (id: string) => Array.isArray(placementId) ? placementId.includes(id) : id === placementId;
    const placementsToSave = savedPlacements.filter((placementDraft) =>
      placementChanged(placementDraft) || (receivesPost(placementDraft.id) && Boolean(managedPostDraft || postAttachment || postPlan)));
    const paymentsToSave = savedPayments.filter(paymentChanged);
    setError("");
    try {
      if (pricing.error) throw new Error(pricing.error);
      if (pricing.pricing && (freeDeal || paymentsToSave.length || placementsToSave.some((draft) =>
        toNumber(draft.agreedPrice) !== toNumber(sale.placements.find(p => p.id === draft.id)?.agreedPrice)
      ))) throw new Error(pricing.conflict);
      if (stale) throw new Error(t("dealCard.error.staleSave"));
      if (placementsToSave.some((item) => !isValidZonedDateTimeInput(item.date, item.time)) ||
          paymentsToSave.some((item) => !resolvePaymentTime(item.paidDate, item.paidTime, paymentTimezone))) {
        throw new Error(t("dealCard.error.dateTime"));
      }
      // A recorded positive payment is never zeroed by a blank or malformed amount; historical zero payments stay editable.
      if (!freeDeal && paymentsToSave.some((item) => !AMOUNT_PATTERN.test(item.amount.trim()) ||
          (Number(item.amount) <= 0 && toNumber(sale.payments?.find((original) => original.id === item.id)?.amount) > 0))) {
        throw new Error(t("dealCard.error.amount"));
      }
      // The server stores money to 30 decimal places and rejects finer values.
      if (paymentsToSave.some((item) => finerThanMoneyColumn(sale.payments?.find((stored) => stored.id === item.id), toNumber(item.amount), normalizedPaymentAllocations(item))) ||
          placementsToSave.some((item) => !fitsMoneyColumn(sent(item.agreedPrice)))) {
        throw new Error(t("dealCard.error.digits"));
      }
      // Stored shares that this edit keeps as they are (a time or text change) are the server's to judge.
      const financiallyChanged = (item: PaymentDraft) => {
        const original = sale.payments?.find((stored) => stored.id === item.id);
        return !original || toNumber(item.amount) !== toNumber(original.amount) || !equalPaymentAllocations(item, original);
      };
      if (paymentsToSave.some((item) => (financiallyChanged(item) && allocationsExceedAmount(sale.payments?.find((stored) => stored.id === item.id), toNumber(item.amount), normalizedPaymentAllocations(item))) || (item.allocations ?? []).some((allocation) => Number(allocation.amount) < 0 || !Number.isFinite(Number(allocation.amount))))) {
        throw new Error(t("dealCard.error.allocations"));
      }
      if (paymentsToSave.some((item) => item.currency !== sale.settlementCurrency)) {
        throw new Error(t("dealCard.error.currency", { currency: currencyLabel(sale.settlementCurrency) }));
      }
      if (paymentsToSave.some((item) => normalizedPaymentAllocations(item).some((allocation) =>
        sale.placements.find((placement) => placement.id === allocation.placementId)?.currency !== sale.settlementCurrency))) {
        throw new Error(t("dealCard.error.allocationCurrency"));
      }
      const overbooked = firstOverbookedPlacement(
        sale,
        paymentsToSave.map((item) => ({ id: item.id, allocations: normalizedPaymentAllocations(item) })),
        new Map(savedPlacements.map((p) => [p.id, p.agreedPrice])),
      );
      if (overbooked) {
        const channel = channels.get(sale.placements.find((p) => p.id === overbooked)?.telegramChannelId ?? "")?.title ?? t("dealCard.error.aPlacement");
        throw new Error(t("dealCard.error.overbooked", { channel }));
      }
      if (!freeDeal && placementsToSave.some((draft) => {
        const prior = sale.placements.find((placement) => placement.id === draft.id);
        return prior && toNumber(prior.agreedPrice) !== toNumber(draft.agreedPrice) && priceBelowAllocations(sale, draft.id, toNumber(draft.agreedPrice));
      })) {
        throw new Error(t("dealCard.error.belowAllocated"));
      }
      const result = await run(() => props.onSave(sale, {
        origin,
        sellerMemberId: sellerMemberId || null,
        buyerContact: newUsername || buyerContact.trim(),
        ...(picked ? { client: { name: picked.displayName, telegram: picked.telegramUsername ?? null } } : {}),
        returnType,
        returnComment: returnComment.trim() || null,
        ...(pricing.pricing ? { pricing: pricing.pricing } : {}),
        ...(freeDeal ? { freeDeal: true } : {}),
        expectedAccountId,
        advertiserId: selectedAdvertiserId,
        placements: placementsToSave.map((p) => {
          const original = sale.placements.find((item) => item.id === p.id);
          const sameSchedule = original &&
            p.date === channelLocalDateKey(original.scheduledAt, original.timezone) &&
            p.time === channelLocalTime(original.scheduledAt, original.timezone);
          return {
            id: p.id,
            expectedUpdatedAt: original?.updatedAt,
            scheduledAt: sameSchedule ? original.scheduledAt : zonedDateTimeToUtc(p.date, p.time, p.timezone).toISOString(),
            timezone: p.timezone,
            agreedPrice: toNumber(p.agreedPrice),
            recommendedPrice: toNumber(p.recommendedPrice),
            minimumPrice: toNumber(p.minimumPrice),
            currency: original?.currency ?? sale.settlementCurrency,
            manualPriceReason: p.manualPriceReason.trim() || null,
            ...(original && (p.telegramAdProductId !== placementFormatId(original) || p.topDurationMinutes !== original.topDurationMinutesSnapshot)
              // "No format" is said in so many words: the server keeps a sold feed that an edit does not name.
              ? { ...adFormatRequest(p.telegramAdProductId, p.topDurationMinutes), ...(p.telegramAdProductId ? {} : { feedDurationHours: null }) } : {}),
            ...(managedPostDraft && receivesPost(p.id) ? { managedPostDraft } : {}),
            ...(postAttachment && receivesPost(p.id) ? { postAttachment } : {}),
            ...(postPlan && receivesPost(p.id) ? { postPlan } : {}),
          };
        }),
        payments: paymentsToSave.map((p) => {
          const amount = toNumber(p.amount);
          const original = sale.payments?.find((item) => item.id === p.id);
          const sameTime = original && p.paidDate === channelLocalDateKey(original.paidAt, paymentTimezone) &&
            p.paidTime === channelLocalTime(original.paidAt, paymentTimezone);
          return {
            id: p.id,
            expectedUpdatedAt: original?.updatedAt,
            accountId: p.accountId,
            amount,
            currency: props.accounts.find((a) => a.id === p.accountId)?.currency ?? p.currency,
            paidAt: sameTime ? original.paidAt : resolvePaymentTime(p.paidDate, p.paidTime, paymentTimezone)!.toISOString(),
            notes: p.notes.trim() || null,
            allocations: normalizedPaymentAllocations(p),
          };
        }),
      }), { successMessage: t("dealCard.saved") });
      // What was saved and what was not stays in the window after the alert is gone.
      if (result.status === "error" && result.error instanceof SavedInPartError) { setError(result.error.message); setSavedInPart(result.error.placementId); }
      if (result.status !== "success") return false;
      finish();
      return true;
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("dealCard.error.save"),
      );
      return false;
    }
  };

  const changePricing = (next: typeof priceDraft) => {
    setPriceDraft(next);
    setError("");
  };

  const closeSubview = () => {
    setSelectedId(null);
    setSharedPostOpen(false);
  };
  const overview: DealOverviewProps = {
    sale,
    origin,
    sellerMemberId,
    buyerContact,
    freeDeal,
    refundsPaidDeal,
    onFreeDeal: pricing.leads ? undefined : setFreeDeal,
    expectedAccount: pricing.leads || sale.externalChannelOwner || sale.financeSkipped || sale.status === "CANCELLED" || freeDeal || payments.length
      ? undefined : { value: expectedAccountId, onChange: setExpectedAccountId },
    kindSwitch: <DealKindSwitch draft={priceDraft} disabled={freeDeal || saving} onChange={changePricing} />,
    leadFields: pricing.leads ? (
      <DealLeadFields draft={priceDraft} onChange={changePricing} disabled={freeDeal || saving}
        currency={currency} total={pricing.total} received={pricing.received} />
    ) : null,
    pricingTotal: pricing.total,
    leadDraft: pricing.leads ? priceDraft : undefined,
    selectedAdvertiserId,
    clientChanged,
    selectedClient: v2 && picked ? picked : sale.advertiserId
      ? {
          id: sale.advertiserId,
          displayName:
            sale.advertiser?.displayName ??
            sale.advertiserNameSnapshot ??
            sale.advertiserName,
          telegramUsername:
            sale.advertiser?.telegramUsername ??
            sale.advertiserTelegramSnapshot ??
            sale.advertiserTelegram,
          photoUrl: sale.advertiser?.photoUrl,
        }
      : null,
    onSearchAdvertisers: props.onSearchAdvertisers,
    onSelectAdvertiser: (advertiser) => {
      setPickedClient(advertiser);
      setSelectedAdvertiserId(advertiser?.id ?? null);
      // The deal's own client chosen again is no change: the contact is the stored one.
      if (v2 && advertiser && advertiser.id === sale.advertiserId) setBuyerContact(savedBuyer(sale, v2));
      else if (advertiser) {
        setBuyerContact(
          advertiser.telegramUsername ??
            advertiser.email ??
            advertiser.phone ??
            "",
        );
      }
    },
    channels,
    payments,
    accounts: props.accounts,
    paymentTimezone,
    paymentOpen,
    onOrigin: setOrigin,
    onSellerMember: setSellerMemberId,
    onBuyerContact: setBuyerContact,
    onPlacement: setSelectedId,
    onSharedPost: props.onUpdateSharedPost
      ? () => {
          if (dirty) setError(t("dealCard.error.unsaved"));
          else setSharedPostOpen(true);
        }
      : undefined,
    productsByChannelId: productsByChannelId,
    onApplyAll: applyChangesToAllPlacements,
    drafts: placements,
    onTogglePayment: () => {
      // Closing the transaction editor discards the free choice: no hidden state is saved.
      if (paymentOpen) setFreeDeal(false);
      setPaymentOpen(!paymentOpen);
    },
    onCreatePayment: props.onCreatePayment
      ? async (payload) => {
          if (stale || dirty) throw new ReceiptNotSent(t(stale ? "dealCard.error.stalePayment" : "dealCard.error.unsaved"));
          setRecordingPayment(true);
          try {
            await props.onCreatePayment?.(sale, payload);
            setPaymentOpen(false);
            finish();
          } finally {
            setRecordingPayment(false);
          }
        }
      : undefined,
    onDeleteSale: props.onDeleteSale && (async () => props.onDeleteSale?.(sale)),
    onPayLeads: props.onPayLeads
      ? () => {
          if (dirty) setError(t("dealCard.error.unsaved"));
          else props.onPayLeads?.();
        }
      : undefined,
    onChangeCurrency: props.onChangeCurrency
      ? async (payload) => {
          if (stale) throw new Error(t("dealCard.error.staleCurrency"));
          requireNoDraft();
          await props.onChangeCurrency?.(sale, payload);
          finish();
        }
      : undefined,
    onPayment: changePayment,
    onDeletePayment: props.onDeletePayment ? setPaymentToDelete : undefined,
    onAction: async (action, placement) => {
      if (stale) {
        setError(t("dealCard.error.stalePublications"));
        return;
      }
      try {
        requireNoDraft();
        await props.onAction(sale, action, placement);
        if (v2 || action === "delete-publications") finish();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t("dealCard.error.publication"));
      }
    },
    onSave: save,
    saving,
    error,
  };
  const sharedPostEditor = sharedPostOpen ? (
    <AdSaleSharedPostEditor
      sale={sale}
      channelTitle={t("dealCard.post.title")}
      onSave={async (nextDraft) => {
        const update = props.onUpdateSharedPost;
        if (!update) throw new Error(t("dealCard.error.sharedUnavailable"));
        requireFreshDeal();
        const result = await run(() => update(sale, nextDraft), { successMessage: t("dealCard.sharedPostSaved") });
        if (result.status === "success") finish();
      }}
      onRecreateViaBot={async () => {
        if (!props.onRecreateSharedPostViaBot) throw new Error(t("dealCard.error.recreateUnavailable"));
        requireFreshDeal();
        await props.onRecreateSharedPostViaBot(sale);
      }}
    />
  ) : null;
  const placementEditor: PlacementEditorProps | null = placement && draft ? {
    sale,
    placement,
    draft,
    currency,
    channelName: channels.get(placement.telegramChannelId)?.title ?? t("dealCard.channelFallback"),
    channelPhotoUrl: channels.get(placement.telegramChannelId)?.photoUrl ?? null,
    products: [
      ...(productsByChannelId[placement.telegramChannelId] ?? []),
      ...(v2 ? (props.productsByChannelId[placement.telegramChannelId] ?? []).filter((product) => product.isActive === false && product.id === placement.telegramAdProductId) : []),
    ],
    onChange: changePlacement,
    onLoadPosts: () => props.onLoadPlacementPosts?.(placement) ?? Promise.resolve([]),
    onSave: (managedPostDraft, postAttachment, postPlan) => save(placement.id, managedPostDraft, postAttachment, undefined, postPlan),
    saving,
    error,
    workspaceId: props.systemBotWorkspaceId,
    systemBotUsername: props.systemBotUsername,
    systemBotConnected: props.systemBotConnected,
  } : null;
  const deletePayment = paymentToDelete ? (
    <DealFinanceTransactionDeleteModal
      onClose={() => setPaymentToDelete(null)}
      dealAmount={sale.totalAgreedAmount ?? "0"}
      currency={sale.settlementCurrency}
      onConfirm={async (clearDealAmount) => {
        if (!props.onDeletePayment) return;
        // Failures propagate: the delete window shows the alert and stays open.
        if (stale) throw new Error(t("dealCard.error.staleDelete"));
        requireNoDraft();
        await props.onDeletePayment(sale, paymentToDelete, {
          clearDealAmount,
          expectedUpdatedAt: sale.payments?.find((payment) => payment.id === paymentToDelete)?.updatedAt,
        });
        setPayments((items) => items.filter((payment) => payment.id !== paymentToDelete));
        if (!v2) setPaymentOpen(false);
        setPaymentToDelete(null);
        finish();
      }}
    />
  ) : null;
  if (v2) return (
    <DealCardWindow
      overview={overview}
      sharedPost={sharedPostEditor}
      placement={placementEditor}
      bot={{ connected: props.systemBotConnected, username: props.systemBotUsername, workspaceId: props.systemBotWorkspaceId }}
      onSavePost={(placementIds, postDraft, postPlan) => save(placementIds, postDraft, undefined, undefined, postPlan)}
      onSaveAll={async (changes) => {
        const drafts = applyChangesToAllPlacements(changes);
        // A refused change stays on its own screen, not among the changes of the deal.
        if (drafts && !await save(undefined, undefined, undefined, drafts)) setPlacements(placements);
      }}
      view={view}
      onView={(next) => { setError(""); setView(next); }}
      onLeaveSubview={closeSubview}
      dirty={dirty}
      stale={showStale}
      hasNewer={props.sale !== sourceSale}
      onReload={reload}
      onClose={props.onClose}
    >
      {deletePayment}
    </DealCardWindow>
  );

  return (
    <Modal
      open={props.open}
      loading={saving}
      onClose={props.onClose}
      title={
        sharedPostOpen
          ? t("dealCard.sharedPostTitle")
          : placement
            ? t("dealCard.placementTitle")
            : t("dealCard.titleWithClient", { client: adSaleClientName(sale) })
      }
      size="xl"
      leadingHeaderAction={
        placement || sharedPostOpen ? (
          <ModalBackButton
            label={t("dealCard.backToDeal")}
            onClick={closeSubview}
          />
        ) : null
      }
    >
      {showStale && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-100" role="status">
          {t("dealCard.stale")}
          <button type="button" onClick={reload} className="underline">{t("dealCard.reload")}</button>
        </div>
      )}
      {sharedPostEditor ?? (placement && draft
        ? <PlacementEditor key={placement.id} {...placementEditor!} />
        : <DealOverview {...overview} />)}
      {deletePayment}
    </Modal>
  );
}

function normalizedPaymentAllocations(payment: PaymentDraft) {
  return (payment.allocations ?? []).map(({ placementId, amount }) => ({ placementId, amount: toNumber(amount) })).filter(({ amount }) => amount > 0);
}

function equalPaymentAllocations(payment: PaymentDraft, original: NonNullable<TelegramAdSale["payments"]>[number]) {
  const allocations = normalizedPaymentAllocations(payment);
  const prior = original.allocations ?? [];
  return allocations.length === prior.length && allocations.every((value) =>
    prior.some((entry) => entry.telegramAdSalePlacementId === value.placementId && toNumber(entry.amount) === value.amount),
  );
}
