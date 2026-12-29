import { isExternalAdSaleClientContact } from "@telegram-system/shared";
import { useEffect, useMemo, useState } from "react";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { getAdSaleCheckoutWorkspace, isAdSaleCheckoutWorkspace } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { useQuery } from "@tanstack/react-query";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import {
  expandNetworkChannelIds,
  toNumber,
  zonedDateTimeToUtc,
  isValidZonedDateTimeInput,
  sumMoneyAmounts,
} from "@/lib/features/growth/telegram-ad-sales";
import { withEveryFeed } from "./ad-format-choice";
import { payLeadsSummary } from "./pay-leads-model";
import { hasPlacementPostContent } from "./placement-post/placement-post-content";
// prettier-ignore
import type { QuoteRequestDraft, SalePlacementDraft } from "./ad-sale-types";
import {
  commonAdSaleFormats,
  createPlacementDraft,
  productPrice,
  resolveAdSaleCurrency,
  placementKey,
} from "./ad-sale-placement-draft";
import { inheritedPlacementTime } from "./ad-sale-placement-time";
import { useAdSaleQuotePreview } from "./ad-sale-quote-preview";
import { creativeProblem, placementLinkId } from "./ad-sale-client-link";
import { useOwnLinks } from "./use-own-links";
import { useLeadsDefaultChannels } from "./use-leads-default-channels";
import {
  defaultAdSaleAccountId,
  useAdSaleModalSession,
} from "./ad-sale-modal-session";
import { useAdSaleNetworkPricing } from "./ad-sale-network-pricing";
import { isValidTelegramUsernameInput } from "./ad-sale-client-field";
import { DIRECT_SALE_NAME, isAdSaleClientName } from "./ad-sale-client-name";
import { useAdSalePlacementLoaders } from "./use-ad-sale-placement-loaders";
import { renderAdSaleInviteLink } from "./ad-sale-invite-template";
import { resolvePaymentTime } from "./payment-time";
import { promoContainsInviteToken } from "../ad-campaigns/promo-invite-template";
export { defaultAdSaleAccountId };
export type { AdSaleModalProps } from "./ad-sale-modal-types";
import type { AdSaleModalProps } from "./ad-sale-modal-types";
import { useUiText } from "@/i18n/ui-text";
import { useUnknownAccount } from "./deal-expected-account";
/**
 * `clientByName`: a new client may be typed by name, phone or email, not only by @username.
 * `everyFeed`: also feeds the channel has no format for.
 * `timeByDay`: a channel added to a day takes the time of that day, also when the days differ.
 * `asksForPost`: a placement without a post is sent as "add later", or as "no post" if that was chosen.
 * `ownTotal`: the window fills in the total price itself.
 */
export function useAdSaleModalController(options: AdSaleModalProps, { clientByName = false, everyFeed = false, timeByDay = false, asksForPost = false, ownTotal = false } = {}) {
  const tx = useUiText();
  // prettier-ignore
  const {
    open, onClose, accounts, channels, networks,
    productsByChannelId: providedProductsByChannelId,
    defaultCurrency, workspaceTimezone, initialTime, initialChannelId, initialScheduledAt,
    onLoadPublishedPosts, onRequestQuotePreview, onSubmit,
  } = options;
  const [postMode, setPostMode] = useState<"shared" | "individual" | "none">(
    "shared",
  );
  const [storedPlacements, setPlacements] = useState<SalePlacementDraft[]>([]);
  // A date and time are typed and shown in the workspace zone, also in a draft saved before the workspace changed it.
  const placements = useMemo(
    () => storedPlacements.map((item) => item.timezone === workspaceTimezone ? item : { ...item, timezone: workspaceTimezone }),
    [storedPlacements, workspaceTimezone],
  );
  const placementAmount = useMemo(
    () => sumMoneyAmounts(placements.map((placement) => placement.agreedPrice)),
    [placements],
  );
  const networkPricing = useAdSaleNetworkPricing({
    open,
    placements,
    setPlacements,
    ownTotal,
  });
  // prettier-ignore
  const {
    leads, setLeads, leadPricing, setLeadPricing, clientLink, setClientLink, externalSale, setExternalSale, externalChannelOwner, setExternalChannelOwner, externalAmount, setExternalAmount,
    advertiserTelegram, setAdvertiserTelegram, advertiserContact, setAdvertiserContact,
    selectedAdvertiser, setSelectedAdvertiser, selectedAdvertiserId, setSelectedAdvertiserId,
    advertiserMatches, setAdvertiserMatches, assignedMemberId, setAssignedMemberId, fillSeller, sellerChosen, setSellerChosen, dropSellerChoice,
    saleOrigin, setSaleOrigin, financeSkipped: skipPlacementFinance, setFinanceSkipped, paymentLater: laterChosen, setPaymentLater, placementPaymentLater, setPlacementPaymentLater,
    accountId: chosenAccountId, accountCurrency, setAccountId, accountManuallySelectedRef, paymentDate, setPaymentDate, paymentTime, setPaymentTime,
    channelSelectionMode, setChannelSelectionMode, selectedNetworkId, setSelectedNetworkId,
    selectedChannelIds, setSelectedChannelIds, placementDateRange, setPlacementDateRange,
    placementDates, setPlacementDates, dayChosen, setDayChosen,
    submissionError, setSubmissionError,
    pendingDrafts, draftId, publishedPostsByPlacement,
    setPublishedPostsByPlacement, postsLoadingByPlacement, setPostsLoadingByPlacement,
    clearCurrentDraft,
    currentDraft,
    restoreDraft,
    setCheckoutKey,
    continueDraft, continueSavedDraft, keepDraftAs, setDraftKey, isMeaningfulDraft, storedDraftKey, deleteDraft, createNewDraft,
    showDraftPicker,
  } = useAdSaleModalSession(options, {
    postMode,
    setPostMode,
    placements,
    setPlacements,
    networkPricing,
    trackSellerChoice: clientByName,
  });
  const chooseLeads = useLeadsDefaultChannels({ leads, setLeads, draftId, channelSelectionMode, setChannelSelectionMode,
    selectedNetworkId, selectedChannelIds, setSelectedChannelIds, slotChannelId: initialChannelId }, channels);
  const financeSkipped = !externalSale && (leads || skipPlacementFinance);
  // Every window keeps it, also one without the switch: a shared draft must not turn into money that never came.
  const paymentLater = !externalSale && (leads || !financeSkipped) && laterChosen;
  // The expected account is only a hint: one that is closed, or that this member may not see, is neither shown nor sent.
  // What the seller chose stays in the draft and names the sale when it is sent again.
  const accountId = paymentLater && !accounts.some((account) => account.id === chosenAccountId && account.isActive) ? "" : chosenAccountId;
  // Without its currency the sum of the draft would be recorded in the one of the channels.
  const unknownAccount = useUnknownAccount(open && paymentLater && !leads && !accountCurrency ? chosenAccountId : "", options.onLoadAccounts);
  /** Nothing is written to Finance now: a free deal, or one whose money comes later. */
  const unpaid = financeSkipped || paymentLater;
  const paymentAmount = externalSale ? Number(externalAmount.replace(",", ".")) || 0 : placementAmount;
  const effectiveChannelIds = useMemo(
    () =>
      expandNetworkChannelIds({
        selectedChannelIds:
          channelSelectionMode === "channels" ? selectedChannelIds : [],
        selectedNetworkId:
          channelSelectionMode === "network" ? selectedNetworkId : null,
        networks,
      }),
    [channelSelectionMode, networks, selectedChannelIds, selectedNetworkId],
  );
  useOwnLinks({ placements, setClientLink,
    channelIds: channelSelectionMode === "network" && selectedNetworkId && !networks.some((network) => network.id === selectedNetworkId) ? null : effectiveChannelIds });
  const missingProductChannelIds = useMemo(
    () =>
      effectiveChannelIds.filter(
        (channelId) => !(channelId in providedProductsByChannelId),
      ),
    [effectiveChannelIds, providedProductsByChannelId],
  );
  const modalProductsQuery = useQuery({
    queryKey: telegramAdSalesKeys.productsByChannels(missingProductChannelIds),
    queryFn: () =>
      telegramAdSalesApi.listProductsByChannels(missingProductChannelIds),
    enabled: open && !externalSale && missingProductChannelIds.length > 0,
    staleTime: 60_000,
  });
  const productsByChannelId = useMemo(
    () => {
      const own = { ...providedProductsByChannelId, ...(modalProductsQuery.data ?? {}) };
      return everyFeed ? withEveryFeed(own, (channelId) => channels.find((channel) => channel.id === channelId)?.adBaseCurrency ?? defaultCurrency) : own;
    },
    [channels, defaultCurrency, everyFeed, modalProductsQuery.data, providedProductsByChannelId],
  );
  const selectedAccount = useMemo(
    () => accounts.find((account) => account.id === accountId),
    [accountId, accounts],
  );
  const paymentCurrency = useMemo(
    () =>
      (financeSkipped ? undefined : paymentLater ? accountCurrency : selectedAccount?.currency.toUpperCase()) ??
      resolveAdSaleCurrency({
        channelIds: effectiveChannelIds,
        channels,
        placements,
        productsByChannelId,
        fallback: defaultCurrency,
      }),
    [
      channels,
      defaultCurrency,
      effectiveChannelIds,
      placements,
      productsByChannelId,
      selectedAccount,
      accountCurrency,
      paymentLater,
      financeSkipped,
    ],
  );
  const selectedPlacementDates = useMemo(
    () => [...new Set(placementDates.filter(Boolean))].sort(),
    [placementDates],
  );
  const commonTime =
    placements.length &&
    placements.every((placement) => placement.time === placements[0].time)
      ? placements[0].time
      : "";
  const commonFormats = useMemo(
    () =>
      commonAdSaleFormats({
        channelIds: effectiveChannelIds,
        productsByChannelId,
      }),
    [effectiveChannelIds, productsByChannelId],
  );
  const commonFormatName = useMemo(() => {
    const names = placements.map(
      (placement) =>
        productsByChannelId[placement.channelId]?.find(
          (product) => product.id === placement.productId,
        )?.name,
    );
    return names.length && names.every((name) => name && name === names[0])
      ? (names[0] ?? "")
      : "";
  }, [placements, productsByChannelId]);

  useEffect(() => {
    // Placement rows are derived from selected channels and products can arrive after opening.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlacements((current) => {
      if (!effectiveChannelIds.length || !selectedPlacementDates.length)
        return [];
      const byPlacementKey = new Map(
        current.map((item) => [item.key, item] as const),
      );
      const currentFormatNames = current.map(
        (placement) =>
          productsByChannelId[placement.channelId]?.find(
            (product) => product.id === placement.productId,
          )?.name,
      );
      const inheritedFormatName =
        currentFormatNames.length &&
        currentFormatNames.every(
          (name) => name && name === currentFormatNames[0],
        )
          ? currentFormatNames[0]
          : undefined;
      const slot = { channelId: initialChannelId, date: initialScheduledAt?.slice(0, 10), time: initialTime };
      const sharedPost =
        postMode === "shared"
          ? (current.find((placement) => placement.managedPostDraft) ??
            current.find((placement) => placement.postSource))
          : undefined;
      const sharedInviteLink =
        postMode === "shared"
          ? (current.find((placement) => placement.inviteLinkUrl?.trim())
              ?.inviteLinkUrl ?? "")
          : "";
      return effectiveChannelIds.flatMap((channelId) =>
        selectedPlacementDates.map((date) => {
          const key = placementKey(channelId, date);
          const existing = byPlacementKey.get(key);
          const channelProducts = productsByChannelId[channelId] ?? [];
          const defaultProduct =
            channelProducts.find(
              (product) => product.name === inheritedFormatName,
            ) ?? channelProducts[0];
          if (existing) {
            if (existing.productId || !defaultProduct) return existing;
            const price = productPrice(defaultProduct);
            return {
              ...existing,
              productId: defaultProduct.id,
              autoProductId: defaultProduct.id,
              expectedViews: defaultProduct.estimatedViews ?? 0,
              targetCpm: defaultProduct.defaultCpm ?? "0",
              recommendedPrice: price,
              minimumPrice: defaultProduct.minimumPrice ?? price,
              agreedPrice: existing.agreedPriceManuallyEdited
                ? existing.agreedPrice
                : price,
              pricingMode: defaultProduct.defaultPricingMode,
            };
          }
          const added = createPlacementDraft({
            channelId,
            product: defaultProduct,
            date,
            ...inheritedPlacementTime({ current, channelId, date, slot, byDay: timeByDay }),
            timezone: workspaceTimezone,
            ...(sharedPost
              ? {
                  managedPostDraft: sharedPost.managedPostDraft,
                  inviteLinkUrl: sharedInviteLink,
                }
              : {}),
          });
          return sharedPost?.postSource
            ? { ...added, postSource: sharedPost.postSource, postCreativeId: sharedPost.postCreativeId, keptPosts: sharedPost.keptPosts }
            : added;
        }),
      );
    });
  }, [
    effectiveChannelIds,
    productsByChannelId,
    selectedPlacementDates,
    setPlacements,
    postMode,
    workspaceTimezone,
    initialTime,
    initialChannelId,
    initialScheduledAt,
    timeByDay,
  ]);

  const { loadPublishedPosts } = useAdSalePlacementLoaders({
    onLoadPublishedPosts,
    postsLoadingByPlacement,
    setPostsLoadingByPlacement,
    setPublishedPostsByPlacement,
  });

  const quoteRequests = useMemo<QuoteRequestDraft[]>(
    () =>
      placements.map((placement) => ({
        key: placement.key,
        channelId: placement.channelId,
        productId: placement.productId,
        pricingMode: placement.pricingMode,
        date: placement.date,
        time: placement.time,
        timezone: placement.timezone,
      })),
    [placements],
  );

  const quotePreview = useAdSaleQuotePreview({
    open,
    currency: paymentCurrency,
    quoteRequests: financeSkipped || externalSale ? [] : quoteRequests,
    productsByChannelId,
    requestPreview: onRequestQuotePreview,
    setPlacements,
  });

  const paymentInstant = unpaid ? null : resolvePaymentTime(paymentDate, paymentTime, workspaceTimezone);
  const validPaymentDate = unpaid || paymentInstant !== null;
  // Planned price and count of a leads deal are optional, but a half-filled or invalid pair blocks saving.
  const leadFilled = leads && (leadPricing.price.trim() !== "" || leadPricing.count.trim() !== "");
  const leadSummary = payLeadsSummary(leadPricing.price, { lead: leadPricing.count });
  const leadPricingInvalid = leadFilled && (paymentLater && leads
    ? payLeadsSummary(leadPricing.price, { lead: leadPricing.count.trim() || "1" }).invalid
    : leadSummary.invalid);
  const canSubmit = !unknownAccount && validPaymentDate && !leadPricingInvalid && (externalSale ? Boolean(
    externalChannelOwner.trim() && selectedAccount?.isActive &&
    /^\d+(?:[.,]\d{1,2})?$/.test(externalAmount.trim()) && Number.isFinite(paymentAmount) && paymentAmount > 0 &&
    (selectedAdvertiserId || isExternalAdSaleClientContact(advertiserContact))
  ) : (financeSkipped || !quotePreview.limitExceeded) &&
    (financeSkipped || quotePreview.errors.length === 0) &&
    (financeSkipped || quotePreview.hasResolvedQuote) &&
    (unpaid || !!accountId) &&
    (financeSkipped || (paymentAmount > 0 && !networkPricing.priceMissing)) &&
    effectiveChannelIds.length > 0 &&
    placements.length > 0 &&
    placements.every((placement) =>
      isValidZonedDateTimeInput(placement.date, placement.time),
    ) &&
    placements.every(
      (placement) =>
        postMode === "none" ||
        !placement.managedPostDraft ||
        !promoContainsInviteToken(placement.managedPostDraft) ||
        Boolean(placement.inviteLinkUrl?.trim()),
    ) &&
    !creativeProblem({ leads, postMode, clientLink, selectedAdvertiserId, placements }) &&
    (Boolean(selectedAdvertiserId) ||
      !advertiserContact.trim() ||
      isValidTelegramUsernameInput(advertiserContact) ||
      (clientByName && (isAdSaleClientName(advertiserContact) || isExternalAdSaleClientContact(advertiserContact)))) &&
    (financeSkipped ||
      !networkPricing.allocation ||
      Math.round(paymentAmount * 100) ===
        Math.round(networkPricing.allocation.totalAmount * 100)));

  const background = useOptionalBackgroundModal();
  async function submit(rejectReplay = false) {
    if (background?.workspaceId && localStorage.getItem("selected-workspace-id") !== background.workspaceId) {
      setSubmissionError(tx("Switch back to the original workspace to submit this sale."));
      return false;
    }
    const workspaceId = background?.workspaceId || getAdSaleCheckoutWorkspace();
    if (background) return background.run({ title: advertiserContact.trim() || tx("Ad sale"), type: "ad-sale" }, () => performSubmit(workspaceId, rejectReplay));
    return performSubmit(workspaceId, rejectReplay);
  }
  /** The expected account to send. One that is not in the list yet is waited for: the draft must not lose it without a word. */
  async function awaitedAccount(load: NonNullable<AdSaleModalProps["onLoadAccounts"]>) {
    const loaded = await load();
    return loaded.some((account) => account.id === chosenAccountId && account.isActive && account.currency.toUpperCase() === paymentCurrency) ? chosenAccountId : "";
  }
  async function performSubmit(workspaceId: string, rejectReplay: boolean) {
    setSubmissionError("");
    try {
      const sentAccountId = paymentLater && !leads && !accountId && chosenAccountId && options.onLoadAccounts ? await awaitedAccount(options.onLoadAccounts) : accountId;
      const normalizedContact = advertiserContact.trim();
      const hasAdvertiserDetails = Boolean(
        normalizedContact || selectedAdvertiserId,
      );
      const derivedAdvertiserName =
        selectedAdvertiser?.displayName || normalizedContact || DIRECT_SALE_NAME;
      const payload: Parameters<AdSaleModalProps["onSubmit"]>[0] = {
        ...(rejectReplay ? { rejectReplay: true } : {}),
        ...(externalSale ? { externalChannelOwner: externalChannelOwner.trim() } : {}),
        advertiserId: selectedAdvertiserId,
        createAdvertiser: !selectedAdvertiserId && hasAdvertiserDetails,
        advertiserName: derivedAdvertiserName,
        advertiserTelegram:
          normalizedContact.startsWith("@") && !advertiserTelegram.trim()
            ? normalizedContact
            : advertiserTelegram.trim() || undefined,
        advertiserContact: clientByName && !selectedAdvertiserId && isAdSaleClientName(normalizedContact) ? undefined : normalizedContact || undefined,
        ...(leads ? { dealKind: "LEADS" as const } : {}),
        ...(leads && leadPricing.price.trim() ? { leadUnitPrice: Number(leadPricing.price.replace(",", ".")) } : {}),
        ...(leads && leadPricing.count.trim() ? { leadCount: leadSummary.quantity } : {}),
        origin: leads ? undefined : saleOrigin,
        assignedMemberId: assignedMemberId || (clientByName && !sellerChosen ? undefined : null),
        financeSkipped: financeSkipped && !paymentLater,
        ...(paymentLater ? { paymentLater, ...(!leads ? { chosenAccountId: chosenAccountId || undefined } : {}) } : {}),
        accountId: financeSkipped ? undefined : sentAccountId || undefined,
        paymentAmount: financeSkipped ? undefined : paymentAmount,
        paymentPaidAt: paymentInstant?.toISOString(),
        paymentCurrency,
        priceAllocation: financeSkipped || externalSale ? undefined : networkPricing.allocation,
        placements: (externalSale ? [] : placements).map((placement) => ({
          channelId: placement.channelId,
          productId: placement.productId || undefined,
          topMinutes: placement.topMinutes,
          inventoryOpportunityKey:
            placement.inventoryOpportunityKey ?? undefined,
          scheduledAt: zonedDateTimeToUtc(
            placement.date,
            placement.time,
            placement.timezone,
          ).toISOString(),
          timezone: placement.timezone,
          agreedPrice: financeSkipped ? 0 : toNumber(placement.agreedPrice),
          recommendedPrice: financeSkipped
            ? 0
            : toNumber(placement.recommendedPrice),
          minimumPrice: financeSkipped ? 0 : toNumber(placement.minimumPrice),
          expectedViews: placement.expectedViews ?? 0,
          pricingMode: placement.pricingMode,
          manualPriceReason: placement.manualPriceReason.trim() || undefined,
          advertiserLinkId: leads ? placementLinkId(clientLink, selectedAdvertiserId, placement.key, placements.length) : undefined,
          promoId: leads && postMode !== "none" ? placement.managedPostDraft?.promoId : undefined,
          telegramPostId:
            postMode === "none" ? null : (placement.telegramPostId ?? null),
          managedPostDraft:
            postMode !== "none" &&
            hasPlacementPostContent(placement.managedPostDraft)
              ? { ...renderAdSaleInviteLink(
                  placement.managedPostDraft!,
                  placement.inviteLinkUrl ?? "",
                ), openLink: undefined }
              : null,
          postPlan: !asksForPost || postMode !== "none" && (placement.telegramPostId || hasPlacementPostContent(placement.managedPostDraft)) ? undefined
            : placement.postSource === "none" ? "NONE" : "LATER",
          inviteLinkUrl:
            postMode === "none"
              ? undefined
              : placement.inviteLinkUrl?.trim() || undefined,
        })),
      };
      const result = background ? await onSubmit(payload, workspaceId) : await onSubmit(payload);
      if (!background && !isAdSaleCheckoutWorkspace(workspaceId)) return false;
      if (result.conflicts?.length) {
        const byPlacementId = new Map(
          result.conflicts.map((conflict) => [
            String(
              (
                conflict.details?.conflictPlacement as
                  | { id?: string }
                  | undefined
              )?.id ?? "",
            ),
            conflict.message,
          ]),
        );
        setPlacements((current) =>
          current.map((placement) => ({
            ...placement,
            conflict:
              byPlacementId.get(placement.key) ??
              tx("Scheduling conflict detected"),
          })),
        );
        setSubmissionError(
          tx("Some placements conflict with existing reservations."),
        );
        return false;
      }
      clearCurrentDraft();
      if (background) background.close(); else onClose();
      return true;
    } catch (error) {
      if (!background && !isAdSaleCheckoutWorkspace(workspaceId)) return false;
      setSubmissionError(
        error instanceof Error ? error.message : tx("Could not create sale"),
      );
      return false;
    }
  }

  const sharedPostActive =
    postMode === "shared" &&
    placements.length >= 1 &&
    placements.every((placement) =>
      hasPlacementPostContent(placement.managedPostDraft),
    );
  // prettier-ignore
  return {
    leads, setLeads: (next: boolean) => { if (next !== leads) { if (next) setPlacementPaymentLater(laterChosen); setPaymentLater(next || placementPaymentLater); } chooseLeads(next); }, leadPricing, setLeadPricing, clientLink, setClientLink, externalSale, setExternalSale, externalChannelOwner, setExternalChannelOwner, externalAmount, setExternalAmount,
    advertiserTelegram, setAdvertiserTelegram, advertiserContact, setAdvertiserContact,
    selectedAdvertiser, setSelectedAdvertiser, selectedAdvertiserId, setSelectedAdvertiserId,
    advertiserMatches, setAdvertiserMatches, assignedMemberId, setAssignedMemberId, fillSeller, sellerChosen, setSellerChosen, dropSellerChoice,
    saleOrigin, setSaleOrigin, financeSkipped, setFinanceSkipped, paymentLater, unknownAccount, unpaid,
    // One answer about the money at a time: a free deal is not one paid later.
    choosePayment: (kind: "free" | "later", on: boolean) => { if (!leads) setFinanceSkipped(kind === "free" && on); setPaymentLater(kind === "later" && on); },
    accountId, setAccountId, accountManuallySelectedRef, paymentDate, setPaymentDate, paymentTime, setPaymentTime,
    channelSelectionMode, setChannelSelectionMode, selectedNetworkId, setSelectedNetworkId,
    selectedChannelIds, setSelectedChannelIds, placementDateRange, setPlacementDateRange,
    placementDates, setPlacementDates, dayChosen, setDayChosen,
    postMode, setPostMode, placements, setPlacements, submissionError, setSubmissionError, pendingDrafts, draftId,
    publishedPostsByPlacement, postsLoadingByPlacement, paymentAmount, networkPricing,
    quotePreview,
    effectiveChannelIds, paymentCurrency, commonTime, commonFormats, commonFormatName,
    productsByChannelId,
    loadPublishedPosts, canSubmit, leadPricingInvalid, submit, sharedPostActive, continueDraft, continueSavedDraft, keepDraftAs, setDraftKey, isMeaningfulDraft, storedDraftKey, deleteDraft,
    createNewDraft, showDraftPicker, currentDraft, setCheckoutKey, restoreDraft, clearCurrentDraft,
  };
}
