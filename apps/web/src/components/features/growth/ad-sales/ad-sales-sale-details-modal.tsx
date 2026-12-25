"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { DealKindSwitch, DealLeadFields, pricingDraft, useDealPricing, useRememberedLeadPrice } from "./deal-pricing";
import { useModalAction } from "@/hooks/use-modal-action";
import { useEffect, useState } from "react";
import type { TelegramAdProduct, TelegramAdSale, TelegramAdvertiser } from "@telegram-system/shared";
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
import { PlacementEditor, type PaymentDraft, type PlacementDraft, type PlacementPostOption } from "./ad-sales-sale-detail-editors";
import { resolvePaymentTime } from "./payment-time";
import { fitsMoneyColumn, sent } from "@/lib/features/growth/payment-money";
import { allocationsExceedAmount, finerThanMoneyColumn, firstOverbookedPlacement, followPaymentAmount, priceBelowAllocations } from "./payment-reallocation";
import { DealDetailsSkeleton, DealOverview } from "./ad-sales-deal-overview";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { DealOverviewV2 } from "./v2/deal-overview-v2";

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
    managedPostDraft?: PlacementManagedPostDraft;
    postAttachment?: { telegramPostUrl?: string; telegramPostId?: string };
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
  onSearchAdvertisers?: (query: string) => Promise<import("@telegram-system/shared").TelegramAdvertiser[]>;
  /** Last price per lead this client paid; prefills the price when the deal becomes a leads deal. */
  onLoadLeadPrice?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }>;
  systemBotConnected?: boolean;
  systemBotUsername?: string | null;
  systemBotWorkspaceId?: string | null;
  workspaceTimezone?: string;
};

export function SaleDetailsModal(props: SaleDetailsModalProps) {
  if (!props.open) return null;
  if (!props.sale) return (
    <Modal open onClose={props.onClose} title="Deal" size="xl">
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
  const Overview = useIsV2() ? DealOverviewV2 : DealOverview;
  // Hold the exact revision the operator began editing. Background query
  // refreshes must not overwrite the draft or silently advance its version.
  const [sourceSale, setSourceSale] = useState(props.sale);
  const [sourceTimezone, setSourceTimezone] = useState(props.workspaceTimezone);
  const stale = saleRevision(sourceSale) !== saleRevision(props.sale);
  const reload = () => {
    setSourceSale(props.sale);
    setSourceTimezone(props.workspaceTimezone);
  };

  const [placements, setPlacements] = useState<PlacementDraft[]>([]);
  const [payments, setPayments] = useState<PaymentDraft[]>([]);
  // Payments whose allocations the user edited by hand; their allocations no longer follow the amount.
  const [explicitAllocationIds, setExplicitAllocationIds] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
  const [pickedAdvertiser, setPickedAdvertiser] = useState<TelegramAdvertiser | null>(null);
  useRememberedLeadPrice({
    draft: priceDraft,
    setDraft: setPriceDraft,
    advertiserId: selectedAdvertiserId ?? sourceSale.advertiserId,
    currency: sourceSale.settlementCurrency,
    load: props.onLoadLeadPrice,
  });
  const { pending: saving, run } = useModalAction();
  const [error, setError] = useState("");
  const [initializedSaleId, setInitializedSaleId] = useState<string | null>(
    null,
  );
  const [sharedPostOpen, setSharedPostOpen] = useState(false);
  const [paymentToDelete, setPaymentToDelete] = useState<string | null>(null);

  useEffect(() => {
    // Initialize the form after the selected deal has loaded.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrigin(sourceSale.origin);
    setSellerMemberId(
      sourceSale.sellerMemberId ?? sourceSale.assignedMemberId ?? "",
    );
    setBuyerContact(
      sourceSale.advertiserId
        ? sourceSale.advertiserTelegramSnapshot ??
            sourceSale.advertiserTelegram ??
            sourceSale.advertiserContact ??
            sourceSale.advertiserNameSnapshot ??
            sourceSale.advertiserName ??
            ""
        : "",
    );
    setSelectedAdvertiserId(sourceSale.advertiserId);
    setPickedAdvertiser(null);
    setReturnType(sourceSale.returnType ?? "UNSPECIFIED");
    setReturnComment(sourceSale.returnComment ?? "");
    setPriceDraft(pricingDraft(sourceSale));
    setFreeDeal(false);
    setExpectedAccountId(sourceSale.expectedAccountId ?? null);
    setSelectedId(null);
    setSharedPostOpen(false);
    setPaymentOpen(false);
    setPaymentToDelete(null);
    setExplicitAllocationIds(new Set());
    setError("");
    setPlacements(
      sourceSale.placements.map((p) => ({
        id: p.id,
        date: channelLocalDateKey(p.scheduledAt, p.timezone),
        time: channelLocalTime(p.scheduledAt, p.timezone),
        timezone: p.timezone,
        agreedPrice: p.agreedPrice,
        recommendedPrice: p.recommendedPrice,
        minimumPrice: p.minimumPrice,
        manualPriceReason: p.manualPriceReason ?? "",
        telegramAdProductId: p.telegramAdProductId ?? "",
        managedPostId: p.managedPostId ?? "",
        telegramPostId: p.telegramPostId ?? "",
      })),
    );
    const paymentTimezone = sourceTimezone ?? sourceSale.placements[0]?.timezone ?? "UTC";
    setPayments(
      (sourceSale.payments ?? [])
        .filter((p) => p.status !== "VOIDED")
        .map((p) => ({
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
  }, [sourceSale, sourceTimezone]);
  if (initializedSaleId !== sourceSale.id) {
    return (
      <Modal open={props.open} onClose={props.onClose} title="Deal" size="xl">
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
  const channels = new Map(props.channels.map((c) => [c.id, c]));
  // Allocations follow a valid positive amount (and drafted prices) until edited by hand.
  // Blank or malformed amounts keep the current split, so the save is rejected rather than zeroing cash.
  const followAllocations = (id: string, amount: string, paymentDrafts: PaymentDraft[], placementDrafts: PlacementDraft[]) =>
    explicitAllocationIds.has(id) || !AMOUNT_PATTERN.test(amount.trim()) || Number(amount) <= 0 || Number(amount) >= 1e15
      ? null
      : followPaymentAmount(sale, id, amount.trim(), { payments: paymentDrafts, agreedPrices: new Map(placementDrafts.map((p) => [p.id, p.agreedPrice])) });
  const changePlacement = (patch: Partial<PlacementDraft>) => {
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
        const placement = sale.placements.find(
          (item) => item.id === placementDraft.id,
        );
        const product =
          placement && changes.formatName
            ? props.productsByChannelId[placement.telegramChannelId]?.find(
                (candidate) => candidate.name === changes.formatName,
              )
            : undefined;
        if (changes.formatName && !product) {
          throw new Error(
            `Format ${changes.formatName} is unavailable for a placement.`,
          );
        }
        return {
          ...placementDraft,
          ...(changes.date !== undefined ? { date: changes.date } : {}),
          ...(changes.time !== undefined ? { time: changes.time } : {}),
          ...(product ? { telegramAdProductId: product.id } : {}),
        };
      });
      setPlacements(nextPlacements);
      setError("");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not apply changes.",
      );
    }
  };

  const refundsPaidDeal = freeDeal && payments.some((p) => toNumber(sale.payments?.find((o) => o.id === p.id)?.amount) > 0);
  // Free deal: every price and payment is saved as 0 and the payment shares are cleared; nothing is converted.
  const savedPlacements = freeDeal ? placements.map((p) => ({ ...p, agreedPrice: "0" })) : placements;
  const savedPayments = freeDeal ? payments.map((p) => ({ ...p, amount: "0", allocations: [] })) : payments;

  const save = async (
    placementId?: string,
    managedPostDraft?: PlacementManagedPostDraft,
    postAttachment?: { telegramPostUrl?: string; telegramPostId?: string },
  ) => {
    const placementsToSave = savedPlacements.filter((placementDraft) => {
      const original = sale.placements.find((item) => item.id === placementDraft.id);
      return !original ||
        (placementDraft.id === placementId && Boolean(managedPostDraft || postAttachment)) ||
        placementDraft.date !== channelLocalDateKey(original.scheduledAt, original.timezone) ||
        placementDraft.time !== channelLocalTime(original.scheduledAt, original.timezone) ||
        placementDraft.telegramAdProductId !== (original.telegramAdProductId ?? "") ||
        toNumber(placementDraft.agreedPrice) !== toNumber(original.agreedPrice);
    });
    const paymentsToSave = savedPayments.filter((payment) => {
      const original = sale.payments?.find((item) => item.id === payment.id);
      return !original || payment.accountId !== original.accountId ||
        toNumber(payment.amount) !== toNumber(original.amount) ||
        payment.currency !== original.currency ||
        !equalPaymentAllocations(payment, original) ||
        payment.paidDate !== channelLocalDateKey(original.paidAt, paymentTimezone) ||
        payment.paidTime !== channelLocalTime(original.paidAt, paymentTimezone) ||
        payment.notes !== (original.notes ?? "");
    });
    setError("");
    try {
      if (pricing.error) throw new Error(pricing.error);
      if (pricing.pricing && (freeDeal || paymentsToSave.length || placementsToSave.some((draft) =>
        toNumber(draft.agreedPrice) !== toNumber(sale.placements.find(p => p.id === draft.id)?.agreedPrice)
      ))) throw new Error(pricing.conflict);
      if (stale) throw new Error("This deal changed while you were editing. Reload the latest deal before saving.");
      if (placementsToSave.some((item) => !isValidZonedDateTimeInput(item.date, item.time)) ||
          paymentsToSave.some((item) => !resolvePaymentTime(item.paidDate, item.paidTime, paymentTimezone))) {
        throw new Error("Choose a valid date and time before saving.");
      }
      // A recorded positive payment is never zeroed by a blank or malformed amount; historical zero payments stay editable.
      if (!freeDeal && paymentsToSave.some((item) => !AMOUNT_PATTERN.test(item.amount.trim()) ||
          (Number(item.amount) <= 0 && toNumber(sale.payments?.find((original) => original.id === item.id)?.amount) > 0))) {
        throw new Error("Enter a payment amount greater than zero, using digits and a dot for decimals.");
      }
      // The server stores money to 30 decimal places and rejects finer values.
      if (paymentsToSave.some((item) => finerThanMoneyColumn(sale.payments?.find((stored) => stored.id === item.id), toNumber(item.amount), normalizedPaymentAllocations(item))) ||
          placementsToSave.some((item) => !fitsMoneyColumn(sent(item.agreedPrice)))) {
        throw new Error("Amounts can have at most 30 digits after the decimal point.");
      }
      // Stored shares that this edit keeps as they are (a time or text change) are the server's to judge.
      const financiallyChanged = (item: PaymentDraft) => {
        const original = sale.payments?.find((stored) => stored.id === item.id);
        return !original || toNumber(item.amount) !== toNumber(original.amount) || !equalPaymentAllocations(item, original);
      };
      if (paymentsToSave.some((item) => (financiallyChanged(item) && allocationsExceedAmount(sale.payments?.find((stored) => stored.id === item.id), toNumber(item.amount), normalizedPaymentAllocations(item))) || (item.allocations ?? []).some((allocation) => Number(allocation.amount) < 0 || !Number.isFinite(Number(allocation.amount))))) {
        throw new Error("Allocation amounts must be nonnegative and cannot exceed the received payment.");
      }
      if (paymentsToSave.some((item) => item.currency !== sale.settlementCurrency)) {
        throw new Error(`Payment and account currency must match the deal currency (${currencyLabel(sale.settlementCurrency)}). Resolve any historical mismatch before editing cash fields.`);
      }
      if (paymentsToSave.some((item) => normalizedPaymentAllocations(item).some((allocation) =>
        sale.placements.find((placement) => placement.id === allocation.placementId)?.currency !== sale.settlementCurrency))) {
        throw new Error("Allocations must use the deal currency. Clear any historical mismatched allocation before saving.");
      }
      const overbooked = firstOverbookedPlacement(
        sale,
        paymentsToSave.map((item) => ({ id: item.id, allocations: normalizedPaymentAllocations(item) })),
        new Map(savedPlacements.map((p) => [p.id, p.agreedPrice])),
      );
      if (overbooked) {
        const channel = channels.get(sale.placements.find((p) => p.id === overbooked)?.telegramChannelId ?? "")?.title ?? "a placement";
        throw new Error(`Payments together exceed the agreed price of ${channel}. Adjust the allocations before saving.`);
      }
      if (!freeDeal && placementsToSave.some((draft) => {
        const prior = sale.placements.find((placement) => placement.id === draft.id);
        return prior && toNumber(prior.agreedPrice) !== toNumber(draft.agreedPrice) && priceBelowAllocations(sale, draft.id, toNumber(draft.agreedPrice));
      })) {
        throw new Error("The agreed placement price cannot be reduced below allocated cash. Adjust the payment allocations first.");
      }
      const result = await run(() => props.onSave(sale, {
        origin,
        sellerMemberId: sellerMemberId || null,
        buyerContact: buyerContact.trim(),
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
          const productId = p.telegramAdProductId || null;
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
            ...(productId !== (original?.telegramAdProductId ?? null) ? { telegramAdProductId: productId } : {}),
            ...(managedPostDraft && p.id === placementId ? { managedPostDraft } : {}),
            ...(postAttachment && p.id === placementId ? { postAttachment } : {}),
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
      }), { successMessage: "Deal changes saved." });
      if (result.status === "success") props.onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save changes.",
      );
    }
  };

  const changePricing = (next: typeof priceDraft) => {
    setPriceDraft(next);
    setError("");
  };

  return (
    <Modal
      open={props.open}
      loading={saving}
      onClose={props.onClose}
      title={
        sharedPostOpen
          ? "Edit shared post"
          : placement
            ? "Edit placement"
            : `Deal · ${adSaleClientName(sale)}`
      }
      size="xl"
      leadingHeaderAction={
        placement || sharedPostOpen ? (
          <ModalBackButton
            label="Back to deal"
            onClick={() => {
              setSelectedId(null);
              setSharedPostOpen(false);
            }}
          />
        ) : null
      }
    >
      {stale && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-100" role="status">
          This deal was updated elsewhere. Your draft is preserved, but cannot be saved until you reload the latest deal.
          <button type="button" onClick={reload} className="underline">Reload latest deal (discard draft)</button>
        </div>
      )}
      {sharedPostOpen ? (
        <AdSaleSharedPostEditor
          sale={sale}
          channelTitle="Advertising post"
          onSave={async (nextDraft) => {
            const update = props.onUpdateSharedPost;
            if (!update) throw new Error("Shared post editing is unavailable.");
            const result = await run(() => update(sale, nextDraft), { successMessage: "Shared post updated." });
            if (result.status === "success") props.onClose();
          }}
          onRecreateViaBot={() =>
            props.onRecreateSharedPostViaBot
              ? props.onRecreateSharedPostViaBot(sale)
              : Promise.reject(new Error("Bot recreation is unavailable."))
          }
        />
      ) : placement && draft ? (
        <PlacementEditor
          key={placement.id}
          sale={sale}
          placement={placement}
          draft={draft}
          currency={currency}
          channelName={
            channels.get(placement.telegramChannelId)?.title ??
            "Telegram channel"
          }
          channelPhotoUrl={
            channels.get(placement.telegramChannelId)?.photoUrl ?? null
          }
          products={
            props.productsByChannelId[placement.telegramChannelId] ?? []
          }
          onChange={changePlacement}
          onLoadPosts={() =>
            props.onLoadPlacementPosts?.(placement) ?? Promise.resolve([])
          }
          onSave={(managedPostDraft, postAttachment) =>
            save(placement.id, managedPostDraft, postAttachment)
          }
          saving={saving}
          error={error}
          workspaceId={props.systemBotWorkspaceId}
          systemBotUsername={props.systemBotUsername}
          systemBotConnected={props.systemBotConnected}
        />
      ) : (
        <Overview
          sale={sale}
          origin={origin}
          sellerMemberId={sellerMemberId}
          buyerContact={buyerContact}
          freeDeal={freeDeal}
          refundsPaidDeal={refundsPaidDeal}
          onFreeDeal={pricing.leads ? undefined : setFreeDeal}
          expectedAccount={pricing.leads || sale.externalChannelOwner || sale.financeSkipped ? undefined : { value: expectedAccountId, onChange: setExpectedAccountId }}
          kindSwitch={<DealKindSwitch draft={priceDraft} disabled={freeDeal || saving} onChange={changePricing} />}
          leadFields={pricing.leads ? (
            <DealLeadFields draft={priceDraft} onChange={changePricing} disabled={freeDeal || saving}
              currency={currency} total={pricing.total} received={pricing.received} />
          ) : null}
          pricingTotal={pricing.total}
          selectedAdvertiserId={selectedAdvertiserId}
          pickedAdvertiser={pickedAdvertiser}
          selectedClient={
            sale.advertiserId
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
              : null
          }
          onSearchAdvertisers={props.onSearchAdvertisers}
          onSelectAdvertiser={(advertiser) => {
            setSelectedAdvertiserId(advertiser?.id ?? null);
            setPickedAdvertiser(advertiser);
            if (advertiser) {
              setBuyerContact(
                advertiser.telegramUsername ??
                  advertiser.email ??
                  advertiser.phone ??
                  "",
              );
            }
          }}
          channels={channels}
          payments={payments}
          accounts={props.accounts}
          paymentTimezone={paymentTimezone}
          paymentOpen={paymentOpen}
          onOrigin={setOrigin}
          onSellerMember={setSellerMemberId}
          onBuyerContact={setBuyerContact}
          onPlacement={setSelectedId}
          onSharedPost={
            props.onUpdateSharedPost ? () => setSharedPostOpen(true) : undefined
          }
          productsByChannelId={props.productsByChannelId}
          onApplyAll={applyChangesToAllPlacements}
          drafts={placements}
          onTogglePayment={() => {
            // Closing the transaction editor discards the free choice: no hidden state is saved.
            if (paymentOpen) setFreeDeal(false);
            setPaymentOpen(!paymentOpen);
          }}
          onCreatePayment={
            props.onCreatePayment
              ? async (payload) => {
                  if (stale) throw new Error("Reload the latest deal before creating a payment.");
                  await props.onCreatePayment?.(sale, payload);
                  props.onClose();
                }
              : undefined
          }
          onChangeCurrency={
            props.onChangeCurrency
              ? async (payload) => {
                  if (stale) throw new Error("Reload the latest deal before changing its currency.");
                  await props.onChangeCurrency?.(sale, payload);
                  props.onClose();
                }
              : undefined
          }
          onPayment={changePayment}
          onDeletePayment={
            props.onDeletePayment ? setPaymentToDelete : undefined
          }
          onAction={async (action, placement) => {
            if (stale) {
              setError("Reload the latest deal before changing its publications.");
              return;
            }
            try {
              await props.onAction(sale, action, placement);
              if (action === "delete-publications") props.onClose();
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : "Publication update failed.");
            }
          }}
          onSave={save}
          saving={saving}
          error={error}
        />
      )}
      {paymentToDelete ? (
        <DealFinanceTransactionDeleteModal
          onClose={() => setPaymentToDelete(null)}
          dealAmount={sale.totalAgreedAmount ?? "0"}
          currency={sale.settlementCurrency}
          onConfirm={async (clearDealAmount) => {
            if (!props.onDeletePayment) return;
            // Failures propagate: the delete window shows the alert and stays open.
            if (stale) throw new Error("Reload the latest deal before deleting a payment.");
            await props.onDeletePayment(sale, paymentToDelete, {
              clearDealAmount,
              expectedUpdatedAt: sale.payments?.find((payment) => payment.id === paymentToDelete)?.updatedAt,
            });
            setPayments((items) => items.filter((payment) => payment.id !== paymentToDelete));
            setPaymentOpen(false);
            setPaymentToDelete(null);
            props.onClose();
          }}
        />
      ) : null}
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
