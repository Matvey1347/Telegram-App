import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type {
  TelegramAdSaleOrigin,
  TelegramAdvertiser,
  TelegramLeadRotationClient,
} from "@telegram-system/shared";
import type { Account } from "@/lib/api";
import type { useAdSaleNetworkPricing } from "./ad-sale-network-pricing";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { advertiserContact as advertiserContactOf, canonicalTelegramUsername } from "../crm/crm-client-field";
import type { AdSaleLeadPricing } from "./ad-sale-lead-fields";
import { createPlacementDraft } from "./ad-sale-placement-draft";
import { inheritedPlacementTime } from "./ad-sale-placement-time";
import type { AdSaleClientLink } from "./ad-sale-client-link";
import {
  hasMeaningfulAdSaleDraft,
  normalizeAdSaleModalDraft,
  type AdSaleModalDraft,
} from "./ad-sale-modal-draft";
import {
  useWorkspaceModalDrafts,
  type WorkspaceFormDraft,
} from "@/hooks/use-workspace-modal-drafts";
import { moveOwnPostImports } from "@/hooks/telegram-post-import-poll-coordinator";
import { getAdSaleCheckoutWorkspace } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { moveAdSaleAttempts } from "@/lib/features/growth/ad-sale-sent-attempts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import type { PublishedPostOption, SalePlacementDraft } from "./ad-sale-types";
import { saleImportOwner } from "./sale-import-owner";
import type { AdSaleModalProps } from "./ad-sale-modal-types";
import { useUiText } from "@/i18n/ui-text";

export function defaultAdSaleAccountId(
  accounts: Account[],
  assignedMemberId: string,
) {
  const activeAccounts = accounts.filter((account) => account.isActive);
  return (
    (
      activeAccounts.find(
        (account) =>
          assignedMemberId && account.assignedMemberId === assignedMemberId,
      ) ?? activeAccounts[0]
    )?.id ?? ""
  );
}

type AdSalePlacementSession = {
  trackSellerChoice: boolean;
  postMode: "shared" | "individual" | "none";
  setPostMode: Dispatch<SetStateAction<"shared" | "individual" | "none">>;
  placements: SalePlacementDraft[];
  setPlacements: Dispatch<SetStateAction<SalePlacementDraft[]>>;
  networkPricing: ReturnType<typeof useAdSaleNetworkPricing>;
};

export function useAdSaleModalSession(
  {
    open,
    accounts,
    channels,
    productsByChannelId,
    workspaceTimezone,
    initialChannelId,
    initialScheduledAt,
    initialTime,
    initialInventoryOpportunityKey,
    initialAdvertiser,
    sessionOpen,
    systemBotWorkspaceId,
  }: AdSaleModalProps,
  {
    postMode,
    setPostMode,
    placements,
    setPlacements,
    networkPricing,
    trackSellerChoice,
  }: AdSalePlacementSession,
) {
  const tx = useUiText();
  const [leads, setLeads] = useState(false);
  const [leadPricing, setLeadPricing] = useState<AdSaleLeadPricing>({ price: "", count: "", currency: "" });
  const [clientLink, setClientLink] = useState<AdSaleClientLink | null>(null);
  const [externalSale, setExternalSale] = useState(false);
  const [externalChannelOwner, setExternalChannelOwner] = useState("");
  const [externalAmount, setExternalAmount] = useState("");
  const [advertiserTelegram, setAdvertiserTelegram] = useState("");
  const [advertiserContact, setAdvertiserContact] = useState("");
  const [selectedAdvertiser, setSelectedAdvertiser] =
    useState<TelegramAdvertiser | TelegramLeadRotationClient | null>(null);
  const [selectedAdvertiserId, setSelectedAdvertiserId] = useState<
    string | null
  >(null);
  const [advertiserMatches, setAdvertiserMatches] = useState<
    TelegramAdvertiser[]
  >([]);
  const [assignedMemberId, setAssignedMemberId] = useState("");
  const [sellerChosen, setSellerChosen] = useState(false);
  const [saleOrigin, setSaleOrigin] = useState<TelegramAdSaleOrigin>("DIRECT");
  const [financeSkipped, setFinanceSkipped] = useState(false);
  const [paymentLater, setPaymentLater] = useState(false);
  const [placementPaymentLater, setPlacementPaymentLater] = useState(false);
  const [accountId, setAccountId] = useState("");
  /** The currency the chosen account was last seen with. */
  const [seenAccount, setSeenAccount] = useState<{ id: string; currency: string } | null>(null);
  const listedCurrency = accounts.find((account) => account.id === accountId)?.currency.toUpperCase();
  if (listedCurrency && (seenAccount?.id !== accountId || seenAccount.currency !== listedCurrency)) setSeenAccount({ id: accountId, currency: listedCurrency });
  const accountCurrency = listedCurrency ?? (accountId && seenAccount?.id === accountId ? seenAccount.currency : undefined);
  const [paymentDate, setPaymentDate] = useState(() => channelLocalDateKey(new Date(), workspaceTimezone));
  const [paymentTime, setPaymentTime] = useState(() => channelLocalTime(new Date(), workspaceTimezone));
  const [channelSelectionMode, setChannelSelectionMode] = useState<
    "network" | "channels"
  >("network");
  const [selectedNetworkId, setSelectedNetworkId] = useState("");
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>([]);
  const [placementDateRange, setPlacementDateRange] = useState(() => {
    const initialDate =
      initialScheduledAt?.slice(0, 10) ?? new Date().toISOString().slice(0, 10);
    return { from: initialDate, to: initialDate };
  });
  const [placementDates, setPlacementDates] = useState<string[]>(() => [
    initialScheduledAt?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
  ]);
  const [dayChosen, setDayChosen] = useState(Boolean(initialScheduledAt));
  const [submissionError, setSubmissionError] = useState("");
  const [publishedPostsByPlacement, setPublishedPostsByPlacement] = useState<
    Record<string, PublishedPostOption[]>
  >({});
  const [postsLoadingByPlacement, setPostsLoadingByPlacement] = useState<
    Record<string, boolean>
  >({});
  const accountManuallySelectedRef = useRef(false);
  /**
   * The form as the window opened it, and the seller the window put there itself; both decide what counts as an answer.
   * They are state, not refs: a ref runs ahead of the form on the screen, and a press in between takes the
   * window's own change for an answer and leaves a draft that nobody made (#9895).
   */
  const [openedDraft, setOpenedDraft] = useState<AdSaleModalDraft | null>(null);
  const [defaultSeller, setDefaultSeller] = useState("");
  /** The window's own choice of the current member. A choice by hand goes to the state directly. */
  const fillSeller = useCallback((id: string) => {
    setDefaultSeller((current) => current || id);
    setAssignedMemberId(id);
  }, []);
  /** The window's own rule leaves the seller to the default again; an opened draft is not changed by that. */
  const dropSellerChoice = useCallback(() => {
    setOpenedDraft((opened) => opened && { ...opened, sellerChosen: false });
    setSellerChosen(false);
  }, []);
  const createInitialDraft = useCallback((): AdSaleModalDraft => {
    const initialDate =
      initialScheduledAt?.slice(0, 10) ?? new Date().toISOString().slice(0, 10);
    const initialPlacements = initialChannelId
      ? [
          createPlacementDraft({
            channelId: initialChannelId,
            product: productsByChannelId[initialChannelId]?.[0],
            date: initialDate,
            ...inheritedPlacementTime({ current: [], channelId: initialChannelId, date: initialDate, byDay: false,
              slot: { channelId: initialChannelId, date: initialDate, time: initialTime } }),
            timezone: workspaceTimezone,
            inventoryOpportunityKey: initialInventoryOpportunityKey ?? null,
          }),
        ]
      : [];
    return {
      leads: false, leadPrice: "", leadCount: "", leadCurrency: "", externalSale: false, externalChannelOwner: "", externalAmount: "",
      advertiserTelegram: initialAdvertiser?.telegramUsername ?? "",
      advertiserContact:
        initialAdvertiser?.telegramUsername ??
        initialAdvertiser?.email ??
        initialAdvertiser?.phone ??
        "",
      selectedAdvertiserId: initialAdvertiser?.id ?? null,
      assignedMemberId: "",
      saleOrigin: "DIRECT",
      financeSkipped: false,
      paymentLater: false,
      accountId: defaultAdSaleAccountId(accounts, ""),
      paymentDate: channelLocalDateKey(new Date(), workspaceTimezone),
      paymentTime: channelLocalTime(new Date(), workspaceTimezone),
      channelSelectionMode: initialChannelId ? "channels" : "network",
      selectedNetworkId: "",
      selectedChannelIds: initialChannelId ? [initialChannelId] : [],
      placementDateRange: { from: initialDate, to: initialDate },
      placementDates: [initialDate],
      dayChosen: Boolean(initialScheduledAt),
      postMode: "shared",
      placements: initialPlacements,
      networkPricingMode: "total",
      networkTotalPrice: initialPlacements.length
        ? String(
            initialPlacements.reduce(
              (total, placement) =>
                total + Number(placement.recommendedPrice || 0),
              0,
            ),
          )
        : "",
      priceTyped: false,
      ...(trackSellerChoice ? { sellerChosen: false } : {}),
      // The step window fills in the client it is opened with by itself, see `useClientSearch`: that is no answer.
      ...(trackSellerChoice && initialAdvertiser ? { advertiserContact: advertiserContactOf(initialAdvertiser),
        advertiserTelegram: canonicalTelegramUsername(initialAdvertiser.telegramUsername ?? ""),
        saleOrigin: initialAdvertiser.totalSalesCount > 0 ? "REPEAT" as const : "DIRECT" as const } : {}),
    };
  }, [
    accounts,
    initialAdvertiser,
    initialChannelId,
    initialInventoryOpportunityKey,
    initialScheduledAt,
    initialTime,
    productsByChannelId,
    workspaceTimezone,
    trackSellerChoice,
  ]);

  /** The key the sale goes out under. It is part of the draft, so every copy of the draft sends it under the same one. */
  const [checkoutKey, setCheckoutKey] = useState<string>();

  const [savedDraftId, setSavedDraftId] = useState<string>();

  const restoreDraft = useCallback(
    (
      draft: AdSaleModalDraft,
      storedDraft?: WorkspaceFormDraft<AdSaleModalDraft>,
    ) => {
      // An older draft has no payment day; the window puts today there, once: a later change of it is an answer.
      const now = new Date();
      const paymentDay = draft.paymentDate ?? channelLocalDateKey(now, workspaceTimezone);
      const paymentHour = draft.paymentTime ?? channelLocalTime(now, workspaceTimezone);
      // Nor does it say whether its seller was chosen; the classic window never does.
      const opened = { ...draft, paymentDate: paymentDay, paymentTime: paymentHour,
        priceTyped: networkPricing.restoreTotal(draft), sellerChosen: trackSellerChoice ? draft.sellerChosen ?? true : undefined };
      setOpenedDraft(storedDraft ? null : opened);
      setSavedDraftId(draft.savedDraftId);
      setDefaultSeller("");
      setCheckoutKey(draft.checkoutKey);
      setLeads(draft.leads ?? false);
      setLeadPricing({ price: draft.leadPrice ?? "", count: draft.leadCount ?? "", currency: draft.leadCurrency ?? "", source: draft.leadPriceSource,
        sourceAdvertiserId: draft.leadPriceSource === "channel" ? draft.leadPriceAdvertiserId ?? draft.selectedAdvertiserId : undefined });
      setClientLink(draft.clientLink ?? null);
      setExternalSale(draft.externalSale ?? false);
      setExternalChannelOwner(draft.externalChannelOwner ?? "");
      setExternalAmount(draft.externalAmount ?? "");
      setAdvertiserTelegram(draft.advertiserTelegram);
      setAdvertiserContact(draft.advertiserContact);
      setSelectedAdvertiser(
        draft.selectedAdvertiserId === initialAdvertiser?.id
          ? (initialAdvertiser ?? null)
          : null,
      );
      setSelectedAdvertiserId(draft.selectedAdvertiserId);
      setAdvertiserMatches([]);
      setAssignedMemberId(draft.assignedMemberId);
      setSellerChosen(draft.sellerChosen ?? true);
      setSaleOrigin(draft.saleOrigin);
      setFinanceSkipped(draft.financeSkipped ?? false);
      setPaymentLater(draft.paymentLater ?? false);
      setPlacementPaymentLater(draft.placementPaymentLater ?? false);
      // A sale paid later may have no account on purpose.
      accountManuallySelectedRef.current = Boolean(draft.accountId) || draft.paymentLater === true;
      setAccountId(draft.accountId);
      setSeenAccount(draft.accountCurrency ? { id: draft.accountId, currency: draft.accountCurrency } : null);
      setPaymentDate(paymentDay);
      setPaymentTime(paymentHour);
      setChannelSelectionMode(draft.channelSelectionMode);
      setSelectedNetworkId(draft.selectedNetworkId);
      setSelectedChannelIds(draft.selectedChannelIds);
      setPlacementDateRange(draft.placementDateRange);
      // Days that were all taken off stay so: putting one back would change the draft that is only looked at.
      setPlacementDates(draft.placementDates ?? [draft.placementDateRange.from].filter(Boolean));
      setDayChosen(draft.dayChosen ?? true);
      setPostMode(draft.postMode);
      setPlacements(draft.placements);
      networkPricing.setMode(draft.networkPricingMode);
      setSubmissionError("");
      setPublishedPostsByPlacement({});
      setPostsLoadingByPlacement({});
    },
    [initialAdvertiser, networkPricing, setPlacements, setPostMode, trackSellerChoice, workspaceTimezone],
  );

  const currentDraft = useMemo<AdSaleModalDraft>(
    () => ({
      leads, leadPrice: leadPricing.price, leadCount: leadPricing.count, leadCurrency: leadPricing.currency ?? "", ...(leadPricing.source ? { leadPriceSource: leadPricing.source } : {}),
      ...(leadPricing.source === "channel" ? { leadPriceAdvertiserId: leadPricing.sourceAdvertiserId } : {}), externalSale, externalChannelOwner, externalAmount,
      ...(clientLink ? { clientLink } : {}),
      advertiserTelegram,
      advertiserContact,
      selectedAdvertiserId,
      assignedMemberId,
      ...(trackSellerChoice ? { sellerChosen } : {}),
      saleOrigin,
      financeSkipped,
      paymentLater,
      ...(leads && placementPaymentLater ? { placementPaymentLater } : {}),
      ...(paymentLater && accountCurrency ? { accountCurrency } : {}),
      accountId, paymentDate, paymentTime,
      channelSelectionMode,
      selectedNetworkId,
      selectedChannelIds,
      placementDateRange,
      placementDates,
      dayChosen,
      postMode,
      placements,
      networkPricingMode: networkPricing.mode,
      networkTotalPrice: networkPricing.totalPrice,
      priceTyped: networkPricing.typed,
      ...(checkoutKey ? { checkoutKey } : {}),
      ...(savedDraftId ? { savedDraftId } : {}),
    }),
    [
      savedDraftId,
      checkoutKey,
      leads, leadPricing, clientLink, externalSale, externalChannelOwner, externalAmount,
      accountId, accountCurrency, paymentDate, paymentTime,
      advertiserContact,
      advertiserTelegram,
      assignedMemberId,
      sellerChosen,
      trackSellerChoice,
      channelSelectionMode,
      networkPricing.mode,
      networkPricing.totalPrice,
      networkPricing.typed,
      placementDateRange,
      placementDates,
      dayChosen,
      placements,
      postMode,
      saleOrigin,
      financeSkipped,
      paymentLater,
      placementPaymentLater,
      selectedAdvertiserId,
      selectedChannelIds,
      selectedNetworkId,
    ],
  );
  const background = useOptionalBackgroundModal();
  const isMeaningfulDraft = (draft: AdSaleModalDraft) => hasMeaningfulAdSaleDraft(draft, openedDraft && {
    ...openedDraft,
    assignedMemberId: openedDraft.assignedMemberId || defaultSeller,
    accountId: accountManuallySelectedRef.current ? openedDraft.accountId : draft.accountId,
  });
  const drafts = useWorkspaceModalDrafts<AdSaleModalDraft>({
    namespace: "telegram-ad-sales:draft",
    // The website workspace owns this financial draft; an asynchronously
    // resolved bot workspace can be different and must not reset the form.
    workspaceId: background?.workspaceId || selectedWorkspaceDraftScope(),
    schemaVersion: 1,
    open,
    enabled: sessionOpen ?? open,
    value: currentDraft,
    createInitialValue: createInitialDraft,
    normalize: normalizeAdSaleModalDraft,
    onRestore: restoreDraft,
    isMeaningful: isMeaningfulDraft,
    mergeStored: (form, stored) => !form.checkoutKey && stored.checkoutKey ? { ...form, checkoutKey: stored.checkoutKey } : form,
    previewFor: (draft) => ({
      title: draft.advertiserContact || tx("Unfinished Ad Sale draft"),
      subtitle: draft.externalSale ? draft.externalChannelOwner || tx("External channels") : tx("Channels: {count}", { count: draft.selectedChannelIds.length || draft.placements.length }),
      avatars: channels
        .filter((channel) =>
          (draft.selectedChannelIds.length
            ? draft.selectedChannelIds
            : draft.placements.map((placement) => placement.channelId)
          ).includes(channel.id),
        )
        .map((channel) => ({
          label: channel.title,
          imageUrl: channel.photoUrl,
        })),
    }),
  });

  useEffect(() => {
    // The account of a sale paid later stays as it was on the screen: a list that comes late or changes is no answer.
    if (!open || accountManuallySelectedRef.current || paymentLater) return;
    const preferredAccountId = defaultAdSaleAccountId(
      accounts,
      assignedMemberId,
    );
    setAccountId((current) =>
      current === preferredAccountId ? current : preferredAccountId,
    );
  }, [accounts, assignedMemberId, open, paymentLater]);

  return {
    leads, setLeads, leadPricing, setLeadPricing, clientLink, setClientLink, externalSale, setExternalSale, externalChannelOwner, setExternalChannelOwner, externalAmount, setExternalAmount,
    advertiserTelegram,
    setAdvertiserTelegram,
    advertiserContact,
    setAdvertiserContact,
    selectedAdvertiser,
    setSelectedAdvertiser,
    selectedAdvertiserId,
    setSelectedAdvertiserId,
    advertiserMatches,
    setAdvertiserMatches,
    assignedMemberId,
    setAssignedMemberId,
    fillSeller,
    sellerChosen,
    setSellerChosen,
    dropSellerChoice,
    saleOrigin,
    setSaleOrigin,
    financeSkipped,
    setFinanceSkipped,
    paymentLater,
    setPaymentLater,
    placementPaymentLater,
    setPlacementPaymentLater,
    accountCurrency,
    accountId,
    setAccountId,
    accountManuallySelectedRef,
    paymentDate, setPaymentDate, paymentTime, setPaymentTime,
    channelSelectionMode,
    setChannelSelectionMode,
    selectedNetworkId,
    setSelectedNetworkId,
    selectedChannelIds,
    setSelectedChannelIds,
    placementDateRange,
    setPlacementDateRange,
    placementDates,
    setPlacementDates,
    dayChosen,
    setDayChosen,
    submissionError,
    setSubmissionError,
    pendingDrafts: drafts.pendingDrafts,
    draftId: drafts.currentDraft?.id ?? null,
    publishedPostsByPlacement,
    setPublishedPostsByPlacement,
    postsLoadingByPlacement,
    setPostsLoadingByPlacement,
    currentDraft,
    setCheckoutKey,
    restoreDraft,
    clearCurrentDraft: drafts.clearCurrentDraft,
    continueDraft: drafts.continueDraft,
    /** A draft kept on the server goes on under its own id, so its copy in this browser is the same draft, and it is no copy until an answer changes. */
    continueSavedDraft: (saved: WorkspaceFormDraft<AdSaleModalDraft>) => {
      const form = { ...saved.form, savedDraftId: saved.id };
      drafts.continueDraft({ ...saved, form });
      restoreDraft(form);
    },
    /**
     * `from` was saved on the server as `to`, under `key`. Everything that knows the draft by its id goes along: what was
     * sent from it and the post it waits for. By then another draft may be on the screen, which stays as it is.
     */
    keepDraftAs: ({ from, to, key, same }: { from: string; to: string; key?: string; same: boolean }) => {
      const kept = drafts.renameDraft(from, to, form => ({ ...form, savedDraftId: to, checkoutKey: key ?? form.checkoutKey }), form => ({ ...form, savedDraftId: undefined }));
      if (!kept) return;
      const { onScreen, freed } = kept;
      moveAdSaleAttempts({ from, to, freed, same }, background?.workspaceId || getAdSaleCheckoutWorkspace());
      if (systemBotWorkspaceId) moveOwnPostImports(systemBotWorkspaceId, "single",
        { from: saleImportOwner(from), to: saleImportOwner(to), freed: freed && saleImportOwner(freed), same });
      if (onScreen === "renamed") {
        setSavedDraftId(to);
        if (key) setCheckoutKey(key);
      }
      if (onScreen === "unlinked") {
        // What is on the screen is no longer on the server: it is a draft of its own, kept here whatever it holds.
        setOpenedDraft(null);
        setSavedDraftId(undefined);
      }
    },
    isMeaningfulDraft,
    storedDraftKey: (id: string) => drafts.storedDraft(id)?.form.checkoutKey,
    /** The key the draft `id` was sent under, on the screen or not by now. */
    setDraftKey: (id: string, key: string | undefined, emptySnapshot?: AdSaleModalDraft) => {
      const sent = drafts.renameDraft(id, id, form => ({ ...form, checkoutKey: key }), form => form,
        emptySnapshot ? form => hasMeaningfulAdSaleDraft(form, emptySnapshot) : undefined, Boolean(key));
      if (sent?.onScreen) setCheckoutKey(key);
    },
    deleteDraft: drafts.deleteDraft,
    createNewDraft: drafts.createNewDraft,
    showDraftPicker: drafts.showDraftPicker,
  };
}
