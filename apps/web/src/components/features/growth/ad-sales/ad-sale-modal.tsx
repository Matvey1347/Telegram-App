"use client";
import { currencyLabel } from "@/lib/features/finance/currency-label";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { SwitchTrack } from "@/components/ui/buttons";
import { useEffect, useRef, useState } from "react";
import Link from "@/components/navigation/link";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import type { TelegramAdSaleOrigin } from "@telegram-system/shared";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { expandNetworkChannelIds } from "@/lib/features/growth/telegram-ad-sales";
import {
  Button,
  CustomSelect,
  DateInput,
  TimeInput,
  FormField,
  Input,
  Modal,
  ModalBackButton,
} from "@/components/ui/primitives";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { saleDraftRows, savedSaleDraftRows } from "./ad-sale-modal-draft";
import { dealOriginOptions } from "./ad-sale-origin";
import { AdSalePlacementScope } from "./ad-sale-placement-scope";
import { AdSaleNetworkPricing } from "./ad-sale-network-pricing";
import { AdSaleSharedPost } from "./ad-sale-shared-post";
import { AdSaleClientField } from "./ad-sale-client-field";
import { AdSaleLeadFields } from "./ad-sale-lead-fields";
import { applyProductToPlacement } from "./ad-sale-placement-draft";
import { PostsUnderTopsNotice } from "../../telegram/telegram/posts-under-tops-notice";
import { AdSalePlacementCard } from "./ad-sale-placement-card";
import { FormSectionNumber } from "../form-section-number";
import { AdSaleModalSummary } from "./ad-sale-modal-summary";
import { addAdSalePlacementDate } from "@/lib/features/growth/ad-sales-bulk-date-builder";
import { clearAdSaleCheckoutAttempt, getAdSaleCheckoutAttempt, getAdSaleCheckoutWorkspace, isAdSaleCheckoutUncertain, setAdSaleCheckoutAttempt, startDifferentAdSaleAttempt } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { findAdSaleAttempt, shareAdSaleAttempt } from "@/lib/features/growth/ad-sale-sent-attempts";
import { useI18n } from "@/providers/i18n-provider";
import { unknownAccountText } from "./deal-expected-account";
import { Handshake, Plus, Radio, Save, Users } from "lucide-react";
import {
  useAdSaleModalController,
  type AdSaleModalProps,
} from "./ad-sale-modal-controller";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { NewSaleWizard } from "./v2/new-sale/new-sale-wizard";
import { useUiText } from "@/i18n/ui-text";

export type { SalePlacementDraft } from "./ad-sale-types";

export { defaultAdSaleAccountId } from "./ad-sale-modal-controller";

export function AdSaleModal(props: AdSaleModalProps) {
  return useIsV2() ? <NewSaleWizard {...props} /> : <ClassicAdSaleModal {...props} />;
}

function ClassicAdSaleModal(props: AdSaleModalProps) {
  const tx = useUiText();
  const { t } = useI18n();
  const {
    open,
    onClose,
    accounts,
    channels,
    networks,
    productsByChannelId: providedProductsByChannelId,
    onSearchAdvertisers,
    onLoadLeadPrice,
    busy: externalBusy = false,
    headerAction,
    systemBotConnected,
    systemBotUsername,
    systemBotWorkspaceId,
    savedDrafts = [],
    onSaveDraft,
    onDeleteSavedDraft,
  } = props;
  const background = useOptionalBackgroundModal();
  const busy = background ? background.pending : externalBusy;
  const [savingDraft, setSavingDraft] = useState(false);
  const [expandPlacementSettings, setExpandPlacementSettings] = useState(false);
  const [returnToDrafts, setReturnToDrafts] = useState(false);
  const [viewingSavedDrafts, setViewingSavedDrafts] = useState(false);
  const [separateTimesByDate, setSeparateTimesByDate] = useState(false);
  const [separateFormatsByDate, setSeparateFormatsByDate] = useState(false);
  const previousPostModeRef = useRef<"shared" | "individual">("shared");
  const saleOriginManuallySelectedRef = useRef(false);
  useEffect(() => {
    if (open) {
      saleOriginManuallySelectedRef.current = false;
      previousPostModeRef.current = "shared";
    }
  }, [open]);
  const {
    leads, setLeads, leadPricing, setLeadPricing, externalSale, setExternalSale, externalChannelOwner, setExternalChannelOwner, externalAmount, setExternalAmount,
    setAdvertiserTelegram,
    advertiserContact,
    setAdvertiserContact,
    setSelectedAdvertiser,
    selectedAdvertiser,
    selectedAdvertiserId,
    setSelectedAdvertiserId,
    setAdvertiserMatches,
    assignedMemberId,
    setAssignedMemberId,
    fillSeller,
    saleOrigin,
    setSaleOrigin,
    financeSkipped, paymentLater, unpaid, choosePayment,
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
    postMode,
    setPostMode,
    placements,
    setPlacements,
    submissionError,
    pendingDrafts,
    publishedPostsByPlacement,
    postsLoadingByPlacement,
    networkPricing,
    quotePreview,
    paymentAmount,
    paymentCurrency, unknownAccount,
    commonTime,
    effectiveChannelIds,
    commonFormats,
    commonFormatName,
    productsByChannelId,
    loadPublishedPosts,
    canSubmit,
    submit,
    sharedPostActive,
    continueDraft, continueSavedDraft, keepDraftAs, setDraftKey, isMeaningfulDraft, storedDraftKey, draftId,
    deleteDraft,
    createNewDraft,
    showDraftPicker,
    currentDraft,
  } = useAdSaleModalController({
    ...props,
    productsByChannelId: providedProductsByChannelId,
  });
  const saveDraft = async () => {
    if (!onSaveDraft) return;
    setSavingDraft(true);
    try {
      const from = draftId;
      // The step window may have sent this draft: whoever sends it next does so under the same key.
      const workspace = background?.workspaceId || getAdSaleCheckoutWorkspace();
      const sent = findAdSaleAttempt([from, savedDraftId].filter((id) => id != null), workspace, currentDraft.checkoutKey);
      const key = sent ? shareAdSaleAttempt(sent, workspace) : currentDraft.checkoutKey;
      const id = await onSaveDraft(
        key ? { ...currentDraft, checkoutKey: key } : currentDraft,
        savedDraftId,
      );
      // The copy in this browser and the saved draft are one draft from now on.
      if (from) keepDraftAs({ from, to: id, key, same: savedDraftId === id });
    } finally {
      setSavingDraft(false);
    }
  };
  const storedDrafts = savedSaleDraftRows(savedDrafts);
  // The copy of a saved draft names it itself; an older copy is known by its id once the list has loaded.
  const savedDraftId = currentDraft.savedDraftId ?? storedDrafts.find(({ id }) => id === draftId)?.id;
  const pickerDrafts = viewingSavedDrafts ? saleDraftRows(pendingDrafts, storedDrafts) : pendingDrafts;
  const isLocalDraft = (id: string) => pendingDrafts.some((draft) => draft.id === id);
  const uncertain = isAdSaleCheckoutUncertain();
  const shownCurrency = unknownAccount ? "" : paymentCurrency;
  const creatingSale = useRef(false);
  const sentDraft = useRef<string | null>(null);
  const createSale = async () => {
    if (creatingSale.current || isAdSaleCheckoutUncertain()) return;
    creatingSale.current = true;
    const workspace = background?.workspaceId || getAdSaleCheckoutWorkspace();
    const originalKey = (draftId && storedDraftKey(draftId)) || currentDraft.checkoutKey;
    if (originalKey) setAdSaleCheckoutAttempt(originalKey, workspace);
    else if (sentDraft.current && sentDraft.current !== draftId) clearAdSaleCheckoutAttempt(getAdSaleCheckoutAttempt(workspace), workspace);
    const sentKey = getAdSaleCheckoutAttempt(workspace);
    sentDraft.current = draftId;
    const emptySnapshot = !originalKey && !currentDraft.savedDraftId && !isMeaningfulDraft(currentDraft) ? currentDraft : undefined;
    try {
      // Until the answer comes the sale may be there, also when the tab is closed or the answer is lost. The draft
      // carries the key it went out under, so whoever sends it again sends the same sale.
      if (draftId) setDraftKey(draftId, sentKey);
      const published = await submit(Boolean(originalKey));
      // A refusal means that there is no sale: the draft is as it was. The tab forgets the key of a recorded one.
      const refused = !published && !isAdSaleCheckoutUncertain(workspace) && getAdSaleCheckoutAttempt(workspace) === sentKey;
      if (draftId && refused) setDraftKey(draftId, originalKey, emptySnapshot);
      if (refused && originalKey) clearAdSaleCheckoutAttempt(sentKey, workspace);
      if (published && savedDraftId && onDeleteSavedDraft) {
        await onDeleteSavedDraft(savedDraftId, background?.workspaceId || undefined);
      }
    } finally { creatingSale.current = false; }
  };
  const selectedDates = [
    ...new Set(placements.map((item) => item.date)),
  ].sort();
  const dateTimeValues = selectedDates.map((date) => {
    const times = [...new Set(placements.filter((item) => item.date === date).map((item) => item.time))].sort();
    return times.length === 1 ? times[0] : times.join(",");
  });
  const dateFormatValues = selectedDates.map((date) => {
    const names = [...new Set(placements.filter((item) => item.date === date).map((item) => productsByChannelId[item.channelId]?.find((product) => product.id === item.productId)?.name ?? ""))].sort();
    return names.length === 1 ? names[0] : names.join(",");
  });
  const scheduleGroups = selectedDates.map((date) => {
    const datePlacements = placements.filter((item) => item.date === date);
    const times = [...new Set(datePlacements.map((item) => item.time))].sort();
    const formats = [...new Set(datePlacements.map((item) =>
      productsByChannelId[item.channelId]?.find((product) => product.id === item.productId)?.name ?? "",
    ))].sort();
    return {
      date,
      time: times.length > 1 ? tx("Mixed") : times[0] || tx("Not set"),
      format: formats.length > 1 ? tx("Mixed") : formats[0] || undefined,
    };
  });
  const useSeparateTimesByDate = separateTimesByDate || new Set(dateTimeValues).size > 1;
  const useSeparateFormatsByDate = separateFormatsByDate || new Set(dateFormatValues).size > 1;
  return (
    <>
      <Modal
        open={open && (background?.visible ?? true)}
        loading={busy}
        allowCloseWhileLoading={Boolean(background?.pending)}
        readOnlyReason={background?.workspaceId && typeof window !== "undefined" && localStorage.getItem("selected-workspace-id") !== background.workspaceId ? tx("Switch back to the original workspace to edit this sale.") : undefined}
        onClose={() => {
          setReturnToDrafts(false);
          setViewingSavedDrafts(false);
          if (background) background.close(); else onClose();
        }}
        title={tx("New ad sale")}
        headerAction={headerAction}
        leadingHeaderAction={
          !pickerDrafts.length && (returnToDrafts || storedDrafts.length > 0) ? <ModalBackButton
            label={tx("Back to saved drafts")}
            onClick={() => {
              setReturnToDrafts(false);
              setViewingSavedDrafts(true);
              showDraftPicker();
            }}
          />
          : null
        }
        size="2xl"
        footer={!pickerDrafts.length ? (
          <div className="grid grid-flow-col auto-cols-fr gap-2 [&>button]:whitespace-normal sm:flex sm:justify-end [&>button]:sm:px-5">
            {onSaveDraft ? (
              <Button
                type="button"
                variant="secondary"
                disabled={busy || savingDraft}
                onClick={() => void saveDraft()}
              >
                <Save size={16} aria-hidden="true" />
                {savingDraft ? tx("Saving draft…") : tx("Save draft")}
              </Button>
            ) : null}
            <Button
              type="button"
              onClick={() => void createSale()}
              loading={busy}
              // A save on its way would leave the sold draft on the server.
              disabled={!canSubmit || uncertain || savingDraft}
              aria-label={submissionError && !uncertain ? tx("Retry sale creation") : tx("Create sale")}
            >
              {busy ? null : <Plus size={16} aria-hidden="true" />}
              {submissionError && !uncertain ? tx("Retry") : tx("Create sale")}
            </Button>
          </div>
        ) : undefined}
      >
        {uncertain && !busy ? (
          <div role="alert" className="mt-4 rounded-lg border border-amber-700 bg-amber-950/30 px-3 py-2 text-sm text-amber-200">
            <p>{t("adSale.uncertain")}</p>
            {submissionError ? <p className="mt-2">{submissionError}</p> : null}
            <Link className="mt-2 inline-flex rounded-lg bg-neutral-700 px-4 py-2 font-medium text-white hover:bg-neutral-600" href="/ad-sales/sales" onClick={onClose}>{t("adSale.viewSales")}</Link>
            <p className="mt-3">{t("adSale.differentSaleNotice")}</p>
            <Button className="mt-2" variant="secondary" onClick={() => {
              startDifferentAdSaleAttempt();
              createNewDraft();
            }}>{t("adSale.differentSale")}</Button>
          </div>
        ) : null}
        {pickerDrafts.length ? (
          <ModalDraftPicker
            drafts={pickerDrafts}
            titleFor={(draft) =>
              draft.advertiserContact || tx("Unfinished Ad Sale draft")
            }
            onContinue={(draft) => {
              setReturnToDrafts(true);
              setViewingSavedDrafts(false);
              const stored = storedDrafts.find(({ id }) => id === draft.id);
              // The copy in this browser holds what was typed after the last save.
              if (stored && !isLocalDraft(draft.id)) continueSavedDraft(stored);
              else continueDraft(draft);
            }}
            onDelete={(draft) => {
              // One row is one draft: its saved copy and the copy in this browser go together.
              const linked = draft.form.savedDraftId ?? storedDrafts.find(({ id }) => id === draft.id)?.id;
              if (linked) void onDeleteSavedDraft?.(linked);
              if (isLocalDraft(draft.id)) deleteDraft(draft);
            }}
            onCreateNew={() => {
              setReturnToDrafts(true);
              setViewingSavedDrafts(false);
              createNewDraft();
            }}
          />
        ) : (
          <>
            <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
              <div className="flex min-w-0 flex-col gap-4">
                <div
                  role="group"
                  aria-label={tx("Channels used for the sale")}
                  className="grid grid-cols-3 gap-2"
                >
                  {[
                    { label: tx("My channels"), external: false, lead: false, icon: Radio },
                    { label: tx("External channels"), external: true, lead: false, icon: Handshake },
                    { label: t("adSale.leads"), external: false, lead: true, icon: Users },
                  ].map(({ label, external, lead, icon: Icon }) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={externalSale === external && leads === lead}
                      onClick={() => { setExternalSale(external); setLeads(lead); }}
                      className="flex min-h-14 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-neutral-700 bg-neutral-900 px-1 py-2 text-xs font-semibold text-neutral-200 hover:bg-neutral-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 aria-pressed:border-blue-600 aria-pressed:bg-blue-950/55 aria-pressed:text-blue-100 sm:flex-row sm:gap-2 sm:px-2 sm:text-sm"
                    >
                      <Icon size={20} aria-hidden="true" className="shrink-0" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
                <section className="order-1 min-w-0 space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
                  <SectionHeading
                    number="1"
                    title={leads ? tx("Client") : tx("Client and sale origin")}
                  />
                  <div className="grid min-w-0 grid-cols-2 gap-3 [&>div:first-child>div:first-child]:min-h-14 sm:[&>div:first-child>div:first-child]:min-h-7 [&>div>span:first-child]:flex [&>div>span:first-child]:h-14 sm:[&>div>span:first-child]:h-7 [&>div>span:first-child]:items-center">
                    <AdSaleClientField
                      key={open ? "open" : "closed"}
                      contact={advertiserContact}
                      selectedAdvertiserId={selectedAdvertiserId}
                      onContactChange={setAdvertiserContact}
                      onTelegramChange={setAdvertiserTelegram}
                      onSearchAdvertisers={onSearchAdvertisers}
                      allowOtherContactMethods={externalSale}
                      resolveExistingOnNewContact
                      onSelect={(advertiser) => {
                        setSelectedAdvertiser(advertiser);
                        setSelectedAdvertiserId(advertiser?.id ?? null);
                        setAdvertiserMatches([]);
                        if (
                          advertiser &&
                          advertiser.totalSalesCount > 0 &&
                          !saleOriginManuallySelectedRef.current
                        ) {
                          setSaleOrigin("REPEAT");
                        }
                      }}
                    />

                    {!leads && <FormField label={tx("Sale origin")}>
                      <div className="[&>div>button]:h-[42px] [&>div>button]:min-h-0">
                        <CustomSelect
                          value={saleOrigin}
                          onChange={(value) => {
                            saleOriginManuallySelectedRef.current = true;
                            setSaleOrigin(value as TelegramAdSaleOrigin);
                          }}
                          options={dealOriginOptions(t)}
                        />
                      </div>
                    </FormField>}
                    <FormField label={tx("Member")}>
                      <div className="[&>div>button]:h-[42px] [&>div>button]:min-h-0">
                        <MemberSelect
                          value={assignedMemberId}
                          onChange={setAssignedMemberId}
                          onDefault={fillSeller}
                          defaultToCurrent
                        />
                      </div>
                    </FormField>
                    {leads && <InlineSwitch label={t("newSale.leadPayLater")} ariaLabel={t("newSale.leadPayLater")} checked={paymentLater} onChange={on => choosePayment("later", on)} />}
                    <AdSaleLeadFields
                      leads={leads}
                      pricing={leadPricing}
                      setPricing={setLeadPricing}
                      advertiserId={selectedAdvertiserId}
                      currency={paymentCurrency}
                      load={onLoadLeadPrice}
                      disabled={busy}
                    />
                  </div>
                </section>

                {externalSale ? (
                  <section className="order-2 min-w-0 space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
                    <SectionHeading number="2" title={tx("External channels")} />
                    <FormField label={tx("Channel owner")} required>
                      <Input aria-label={tx("Channel owner")} value={externalChannelOwner} maxLength={160}
                        onChange={(event) => setExternalChannelOwner(event.target.value)} />
                    </FormField>
                  </section>
                ) : (
                <div className="order-2 min-w-0 space-y-4 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
                  <SectionHeading
                    number="2"
                    title={tx("Where and when will it run?")}
                  />
                  <AdSalePlacementScope
                    mode={channelSelectionMode}
                    selectedNetworkId={selectedNetworkId}
                    selectedChannelIds={selectedChannelIds}
                    dateToAdd={placementDateRange.from}
                    placementDates={placementDates}
                    commonTime={commonTime}
                    commonFormatName={commonFormatName}
                    placements={placements}
                    separateTimesByDate={useSeparateTimesByDate}
                    separateFormatsByDate={useSeparateFormatsByDate}
                    commonFormats={commonFormats}
                    effectiveChannelIds={effectiveChannelIds}
                    networks={networks}
                    channels={channels}
                    onModeChange={(mode) => {
                      if (mode === "channels" && selectedNetworkId) {
                        setSelectedChannelIds(
                          expandNetworkChannelIds({
                            selectedChannelIds: [],
                            selectedNetworkId,
                            networks,
                          }),
                        );
                      }
                      setChannelSelectionMode(mode);
                    }}
                    onNetworkChange={setSelectedNetworkId}
                    onChannelsChange={setSelectedChannelIds}
                    onDateToAddChange={(date) =>
                      setPlacementDateRange({ from: date, to: date })
                    }
                    onSingleDateChange={(date) => {
                      setPlacementDateRange({ from: date, to: date });
                      setPlacementDates(date ? [date] : []);
                    }}
                    onUseSingleDate={(date) => {
                      setPlacementDateRange({ from: date, to: date });
                      setPlacementDates(date ? [date] : []);
                    }}
                    onAddDate={() => {
                      if (!placementDateRange.from) return;
                      setPlacementDates((current) =>
                        addAdSalePlacementDate(
                          current,
                          placementDateRange.from,
                        ),
                      );
                    }}
                    onRemoveDate={(date) =>
                      setPlacementDates((current) =>
                        current.filter((candidate) => candidate !== date),
                      )
                    }
                    onCommonTimeChange={(time) =>
                      setPlacements((current) =>
                        current.map((placement) => ({ ...placement, time, autoTime: null })),
                      )
                    }
                    onDateTimeChange={(date, time) =>
                      setPlacements((current) =>
                        current.map((placement) =>
                          placement.date === date
                            ? { ...placement, time, autoTime: null }
                            : placement,
                        ),
                      )
                    }
                    onSeparateTimesByDateChange={setSeparateTimesByDate}
                    onSeparateFormatsByDateChange={setSeparateFormatsByDate}
                    onDateFormatChange={(date, formatName) =>
                      setPlacements((current) =>
                        current.map((placement) => {
                          if (placement.date !== date) return placement;
                          const product = productsByChannelId[
                            placement.channelId
                          ]?.find((candidate) => candidate.name === formatName);
                          return product
                            ? applyProductToPlacement(placement, product)
                            : placement;
                        }),
                      )
                    }
                    onCommonFormatChange={(formatName) =>
                      setPlacements((current) =>
                        current.map((placement) => {
                          const product = productsByChannelId[
                            placement.channelId
                          ]?.find((candidate) => candidate.name === formatName);
                          return product
                            ? applyProductToPlacement(placement, product)
                            : placement;
                        }),
                      )
                    }
                  />
                  <div id="ad-sale-placements" className="space-y-3 border-t border-neutral-800 pt-3">
                    <div className="flex min-w-0 flex-col items-start gap-2 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between">
                      <h3 className="text-sm font-semibold text-white">{tx("Placements")}</h3>
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="rounded-full border border-neutral-800 bg-neutral-950 px-3 py-1 text-xs text-neutral-400">
                          {tx(placements.length === 1 ? "{count} placement" : "{count} placements", { count: placements.length })}
                        </span>
                        {placements.length ? (
                          <button
                            type="button"
                            aria-expanded={expandPlacementSettings}
                            onClick={() => setExpandPlacementSettings((value) => !value)}
                            className="rounded-md px-2 py-1 text-xs font-medium text-blue-300 hover:bg-blue-950/40 hover:text-blue-200"
                          >
                            {expandPlacementSettings ? tx("Hide") : tx("Show placements")}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <PostsUnderTopsNotice placements={placements} productsByChannelId={productsByChannelId} channels={channels} />
                    {placements.length ? expandPlacementSettings ? (
                      <div className="space-y-2">
                        {placements.map((placement) => {
                          const channel = channels.find((item) => item.id === placement.channelId);
                          const products = productsByChannelId[placement.channelId] ?? [];
                          const postsKey = `${placement.channelId}:${placement.date}`;
                          return (
                            <AdSalePlacementCard
                              key={placement.key}
                              placement={placement}
                              channel={channel}
                              products={products}
                              currency={shownCurrency}
                              priceLocked={!financeSkipped && networkPricing.mode === "total"}
                              showPricing={!financeSkipped}
                              sharedPostActive={sharedPostActive}
                              individualPostMode={postMode === "individual"}
                              postEnabled={postMode !== "none"}
                              isFirstPlacement={placements[0]?.key === placement.key}
                              allDetailsOpen={false}
                              systemBotConnected={systemBotConnected}
                              systemBotUsername={systemBotUsername}
                              workspaceId={systemBotWorkspaceId}
                              publishedPosts={publishedPostsByPlacement[postsKey] ?? []}
                              postsLoading={postsLoadingByPlacement[postsKey] ?? false}
                              setPlacements={setPlacements}
                              onLoadPublishedPosts={(telegramPostUrl) => loadPublishedPosts(placement, telegramPostUrl)}
                              onManualPriceEdit={() => networkPricing.setMode("per-placement")}
                            />
                          );
                        })}
                      </div>
                    ) : null : (
                      <div className="rounded-xl border border-dashed border-neutral-700 bg-neutral-950/50 p-4 text-sm text-neutral-400">
                        {tx("Select a network or one or more channels to generate booking rows.")}
                      </div>
                    )}
                  </div>
                </div>

                )}
                {!leads && <section className="order-4 min-w-0 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
                  <div className="flex flex-col gap-2 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between">
                    <SectionHeading number="3" title={tx("Payment and financial tracking")} />
                    {!externalSale && <InlineSwitch label={tx("Payment")} ariaLabel={tx("Financial transaction")} checked={!unpaid} onChange={(checked) => choosePayment("free", !checked)} />}
                  </div>
                  <div className="mt-4 space-y-3">
                    {paymentLater && <p className="text-xs text-neutral-400">{tx("Paid later: no payment is recorded now. Switch «Payment» on if the money has come.")}</p>}
                    {!financeSkipped ? (
                    <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:items-start [&>*]:min-w-0 [&_button]:max-w-full [&_button]:min-w-0">
                        <FormField label={paymentLater ? tx("Expected account") : tx("Financial account")} required={!paymentLater}>
                          <CustomSelect
                            value={unknownAccount?.id ?? accountId}
                            onChange={(nextAccountId) => {
                              accountManuallySelectedRef.current = true;
                              setAccountId(nextAccountId);
                            }}
                            placeholder={tx("Select account")}
                            options={[...(unknownAccount ? [{ value: "", label: t("newSale.noAccount") }, { value: unknownAccount.id, label: t("newSale.draftAccount") }] : []), ...accounts
                              .filter((account) => account.isActive)
                              .map((account) => ({
                                value: account.id,
                                label: `${accountDisplayName(account)} (${currencyLabel(account.currency)})`,
                                iconUrl:
                                  account.iconPresentation?.type === "image"
                                    ? account.iconPresentation.url
                                    : undefined,
                                iconEmoji:
                                  account.iconPresentation?.type === "unicode"
                                    ? account.iconPresentation.value
                                    : undefined,
                                iconFallback: account.name,
                              }))]}
                          />
                          {unknownAccount && <p role="status" className="mt-1 text-xs text-amber-300">{t(unknownAccountText(unknownAccount))}</p>}
                        </FormField>
                        {externalSale ? (
                          <FormField label={tx("Amount received ({money})", { money: currencyLabel(paymentCurrency) })} required>
                            <CurrencyAmountInput currency={paymentCurrency} aria-label={tx("Amount received")} value={externalAmount} inputMode="decimal"
                              onChange={(event) => setExternalAmount(event.target.value)} />
                          </FormField>
                        ) : <AdSaleNetworkPricing
                          mode={networkPricing.mode}
                          totalPrice={networkPricing.totalPrice}
                          recommendedTotal={networkPricing.recommendedTotal}
                          allocatedTotal={networkPricing.allocatedTotal}
                          currency={shownCurrency}
                          placementCount={placements.length}
                          quotesReady={quotePreview.hasResolvedQuote}
                          onTotalPriceChange={networkPricing.setTotalPrice}
                        />}
                        {!paymentLater && <>
                          <FormField label={tx("Payment date")} required><DateInput aria-label={tx("Payment date")} value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} /></FormField>
                          <FormField label={tx("Payment time")} required><TimeInput aria-label={tx("Payment time")} value={paymentTime} onChange={(event) => setPaymentTime(event.target.value)} /></FormField>
                          <p className="text-xs text-neutral-400 lg:col-span-2">{tx("Actual receipt time ({timezone}), independent of advertising placement dates.", { timezone: props.workspaceTimezone })}</p>
                        </>}
                      </div>
                    ) : null}
                  </div>
                </section>}

                {externalSale ? null : postMode !== "none" ? (
                <section className="order-5 min-w-0 space-y-3 border-0 bg-transparent p-0 sm:rounded-xl sm:border sm:border-neutral-800 sm:bg-neutral-900/50 sm:p-4">
                  <div className="flex flex-col gap-2 min-[520px]:flex-row min-[520px]:items-start min-[520px]:justify-between">
                  <div className="hidden sm:block"><SectionHeading number={leads ? "3" : "4"} title={tx("Advertising post")} /></div>
                    <div className="flex min-w-0 flex-wrap items-center justify-start gap-x-4 gap-y-2 min-[520px]:justify-end">
                      <InlineSwitch label={tx("Separate posts")} ariaLabel={tx("Separate post per placement")} checked={postMode === "individual"} onChange={(checked) => {
                        setPostMode(checked ? "individual" : "shared");
                        if (checked) setExpandPlacementSettings(true);
                      }} />
                      <InlineSwitch label={tx("Post")} ariaLabel={tx("Advertising post")} checked onChange={(checked) => {
                        if (!checked) {
                          previousPostModeRef.current = postMode === "individual" ? "individual" : "shared";
                          setPostMode("none");
                        }
                      }} />
                    </div>
                  </div>
                    <AdSaleSharedPost
                      placements={placements}
                      channels={channels}
                      mode={postMode}
                      systemBotConnected={systemBotConnected}
                      systemBotUsername={systemBotUsername}
                      workspaceId={systemBotWorkspaceId}
                      setPlacements={setPlacements}
                      onConfigureSeparatePosts={() => setExpandPlacementSettings(true)}
                    />
                </section>
                ) : (
                  <section className="order-5 min-w-0 rounded-none border-0 bg-transparent p-0 sm:rounded-xl sm:border sm:border-neutral-800 sm:bg-neutral-900/50 sm:p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="hidden sm:block"><SectionHeading number={leads ? "3" : "4"} title={tx("Advertising post")} /></div>
                      <InlineSwitch label={tx("Post")} ariaLabel={tx("Advertising post")} checked={false} onChange={() => setPostMode(previousPostModeRef.current)} />
                    </div>
                  </section>
                )}

              </div>
              <AdSaleModalSummary
                advertiser={
                  selectedAdvertiser?.id === selectedAdvertiserId
                    ? selectedAdvertiser.displayName
                    : props.initialAdvertiser?.id === selectedAdvertiserId
                      ? props.initialAdvertiser.displayName
                      : advertiserContact
                }
                clientAvatarUrl={
                  selectedAdvertiser?.id === selectedAdvertiserId
                    ? selectedAdvertiser.photoUrl
                    : props.initialAdvertiser?.id === selectedAdvertiserId
                      ? props.initialAdvertiser.photoUrl
                      : null
                }
                scheduleGroups={externalSale ? [] : scheduleGroups}
                externalChannelOwner={externalSale ? externalChannelOwner : undefined}
                financeSkipped={financeSkipped}
                leadsLabel={leads ? t("adSale.leads") : undefined}
                amount={paymentAmount}
                currency={shownCurrency}
                submissionError={submissionError}
              />
            </div>

            {!uncertain && submissionError ? (
              <p className="mt-4 rounded-lg border border-rose-700 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
                {submissionError}
              </p>
            ) : null}
            {!externalSale && !leads && quotePreview.limitExceeded ? (
              <p className="mt-4 rounded-lg border border-amber-700 bg-amber-950/30 px-3 py-2 text-sm text-amber-200">
                {tx("This selection requires")}{" "}
                {quotePreview.requestCount.toLocaleString()}{" "}{tx("price quotes. Reduce the channels or dates to 10,000 placements or fewer.")}
              </p>
            ) : null}
            {quotePreview.errors.length ? (
              <p className="mt-4 rounded-lg border border-rose-700 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
                {quotePreview.errors[0]}
              </p>
            ) : null}
          </>
        )}
      </Modal>
    </>
  );
}

function SectionHeading({
  number,
  title,
}: {
  number: string;
  title: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-4">
      <FormSectionNumber>{number}</FormSectionNumber>
      <h3 className="min-w-0 text-sm font-semibold text-white">{title}</h3>
    </div>
  );
}

function InlineSwitch({
  label,
  ariaLabel,
  checked,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 text-sm text-neutral-300">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-label={ariaLabel}
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className="relative inline-flex shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
      >
        <SwitchTrack checked={checked} />
      </button>
    </div>
  );
}
