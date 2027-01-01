"use client";

import { FileClock } from "lucide-react";
import Link from "@/components/navigation/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { forgetOwnPostImports } from "@/hooks/telegram-post-import-poll-coordinator";
import { withBotPost } from "@/components/features/telegram/post-choice/post-value";
import { usePostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import { StepField, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { Button } from "@/components/ui/v2/primitives";
import { StepWindow, type WindowStep } from "@/components/ui/v2/step-window";
import { telegramAdSalesApi, workspaceMembersApi } from "@/lib/api";
import { currencyLabel } from "@/lib/features/finance/currency-label";
import { memberKeys } from "@/lib/query-keys";
import { useAuth } from "@/hooks/use-auth";
import { SELF_MEMBER } from "@/components/features/workspace/member-select";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useI18n } from "@/providers/i18n-provider";
import { advertiserContact } from "../../../crm/crm-client-field";
import { useClientLeadPrice } from "../../crm/crm-client-channel-price";
import { useSaleLinks } from "./client-link-choice";
import { useDefaultClientLink } from "./use-default-client-link";
import { clientChannelsKey } from "../../crm/crm-client-link-text";
import { useAdSaleModalController, type AdSaleModalProps } from "../../ad-sale-modal-controller";
import { saleDraftRows, savedSaleDraftRows, type AdSaleModalDraft } from "../../ad-sale-modal-draft";
import { saleImportOwner } from "../../sale-import-owner";
import { isTimeOpen, isTimeUnanswered, isTimeUnconfirmed, settleOpenTimes } from "../../ad-sale-placement-time";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import { creativeClient, placementLinkId } from "../../ad-sale-client-link";
import { PostStep } from "./post-step";
import { LeadStep, PriceStep, useChannelLeadPrice } from "./price-step";
import { ALL_PLACEMENTS, linkedPost, postValue, restorePosts, withPostValue } from "./sale-post";
import { saleProblem, type SaleStepId } from "./sale-problems";
import { saleSummary } from "./sale-summary";
import { counted, quoteProblem } from "./shared";
import { saleHref, useCheckoutAttempt } from "./use-checkout-attempt";
import { useClientSearch } from "./use-client-search";
import { DAYS_AHEAD, saleDays, useFreeTimes, useSuggestedTime } from "./use-free-times";
import { useListPrice } from "./use-list-price";
import { WhenStep } from "./when-step";
import { WhereStep } from "./where-step";
import { WhoStep } from "./who-step";

const selectedWorkspace = () => typeof window === "undefined" ? "" : localStorage.getItem("selected-workspace-id") ?? "";

/** «Продажа рекламы» by steps, over the same controller, drafts and request as the classic window. */
export function NewSaleWizard(props: AdSaleModalProps) {
  const { accounts, channels, networks, workspaceTimezone: timezone, savedDrafts = [], open } = props;
  const i18n = useI18n(), { t } = i18n;
  const background = useOptionalBackgroundModal(), workspaceId = background?.workspaceId || undefined;
  const attempt = useCheckoutAttempt(props);
  const sale = useAdSaleModalController({ ...props, onSubmit: attempt.onSubmit }, { clientByName: true, everyFeed: true, timeByDay: true, asksForPost: true, ownTotal: true });
  const [viewingSaved, setViewingSaved] = useState(false);
  // Whether the suggestions of a resumed draft must wait: a deal may already exist by its key.
  const [held, setHeld] = useState(false);
  const resumedRef = useRef("");
  const [startAt, setStartAt] = useState<SaleStepId>();
  // Answers given over a preselected slot; what the window fills in itself does not count.
  const [edited, setEdited] = useState(false);
  const [sending, setSending] = useState(false);
  const onEdit = () => setEdited(true);
  const originTouchedRef = useRef(false), creating = useRef(false), savedNow = useRef(false);
  // A post asked from the bot is waited for on every question, also after "Back". It fills in the placements as they are
  // when it comes and changes nothing else in them. It belongs to the draft that asked for it: another draft never gets
  // it, it waits until its own one is opened again, and is given up when that one is recorded or deleted.
  const { placements, setPlacements } = sale;
  const bot = usePostChoiceBot({
    workspaceId: props.systemBotWorkspaceId, botUsername: props.systemBotUsername, connected: props.systemBotConnected, context: "Ad sale",
    scope: sale.draftId && saleImportOwner(sale.draftId), wholeRow: ALL_PLACEMENTS, enabled: open && !sale.externalSale && !sale.pendingDrafts.length && placements.length > 0,
    onImported: (owner, draft) => setPlacements(current => current.map(item => item.telegramPostId || owner !== ALL_PLACEMENTS && owner !== item.key ? item
      : withPostValue(item, linkedPost(withBotPost(postValue(item), draft),
        creativeClient(sale.clientLink, sale.selectedAdvertiserId, [item.key], current.length, sale.advertiserContact))))),
  });
  // The placement that waited for its own post is no longer in the sale.
  const waitsForNothing = Boolean(bot.waitingFor) && bot.waitingFor !== ALL_PLACEMENTS && placements.length > 0 && !placements.some(item => item.key === bot.waitingFor);
  useEffect(() => { if (waitsForNothing) bot.cancel(); });
  // Asking the bot answers where the post is, so the draft is kept: the post must find it after a reload.
  const askingBot = { ...bot, take: (owner: string) => {
    setPlacements(current => current.map(item => item.postSource || owner !== ALL_PLACEMENTS && owner !== item.key ? item : { ...item, postSource: "bot" }));
    return bot.take(owner);
  } };
  // The copy of a saved draft names it itself; an older copy is known by its id once the list has loaded.
  const savedDraftId = sale.currentDraft.savedDraftId ?? props.savedDrafts?.find(draft => draft.id === sale.draftId)?.id;
  const draftIds = [sale.draftId ?? undefined, savedDraftId].filter(id => id !== undefined);
  const forgetImports = (draftId: string | null) => {
    if (draftId === sale.draftId) bot.cancel();
    if (draftId && props.systemBotWorkspaceId) forgetOwnPostImports(props.systemBotWorkspaceId, "single", saleImportOwner(draftId));
  };
  const members = useQuery({ queryKey: memberKeys.membersSelect(), queryFn: () => workspaceMembersApi.select(), enabled: open });

  useEffect(() => {
    if (!open) return;
    originTouchedRef.current = false;
    // A new opening starts from the first question.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStartAt(undefined); setViewingSaved(false); setEdited(false);
    setHeld(false); resumedRef.current = "";
  }, [open, props.initialScheduledAt, props.initialTime]);

  // What was sent, or may have been, stays as it is: a repeat has to be the same sale.
  const draftKey = sale.currentDraft.checkoutKey;
  const sentContact = attempt.sentContact(draftIds, draftKey, workspaceId), locked = sending || sentContact !== undefined;
  const search = useClientSearch({ sale, onSearch: query => sale.leads ? telegramAdSalesApi.listLeadRotation(query) : props.onSearchAdvertisers(query), originTouchedRef, enabled: open && !sale.pendingDrafts.length, initial: props.initialAdvertiser,
    frozen: sending || sentContact === sale.advertiserContact, workspaceId: workspaceId ?? selectedWorkspace() });
  const suggests = open && !sale.externalSale && !sale.pendingDrafts.length;
  const clientChannels = useQuery({
    queryKey: [...clientChannelsKey(sale.selectedAdvertiserId ?? ""), false],
    queryFn: () => telegramAdSalesApi.listAdvertiserChannels(sale.selectedAdvertiserId!, false),
    enabled: suggests && sale.leads && Boolean(sale.selectedAdvertiserId),
    placeholderData: undefined,
  });
  const channelRows = sale.selectedAdvertiserId && !clientChannels.isPlaceholderData ? clientChannels.data : undefined;
  // A link picked after the price step cannot change the amount already reviewed.
  const clientChoice = !sale.clientLink?.fromPost && sale.clientLink?.advertiserId === sale.selectedAdvertiserId ? sale.clientLink : null;
  const chosenIds = clientChoice ? (sale.placements.length ? sale.placements.map(placement => placementLinkId(clientChoice, sale.selectedAdvertiserId, placement.key, sale.placements.length)) : [clientChoice.linkId]).filter(Boolean) : [];
  const pricedChannelId = sale.clientLink?.advertiserId === sale.selectedAdvertiserId ? sale.clientLink?.channelId : undefined;
  const chosenChannelIds = [...new Set([...(pricedChannelId ? [pricedChannelId] : []), ...chosenIds.map(id => channelRows?.find(channel => channel.links.some(link => link.id === id))?.id ?? "")])];
  const clientLead = useClientLeadPrice(sale.selectedAdvertiserId ?? "", suggests && sale.leads);
  const clientLinks = useSaleLinks(suggests && sale.leads ? sale.selectedAdvertiserId ?? "" : "");
  useDefaultClientLink({ sale, links: clientLinks.data, enabled: suggests && !locked && !held });
  // An API without the client's price answers with an error: the client then has none.
  const clientPrice = clientLead.data ?? (clientLead.isError ? null : undefined);
  const channelPrices = useMemo(() => channelRows?.map(channel => ({ id: channel.id, leadUnitPrice: channel.leadUnitPrice ?? null, leadCurrency: channel.leadCurrency ?? null })), [channelRows]);
  useChannelLeadPrice({ sale, channelPrices, clientPrice, chosenChannelIds, enabled: suggests && sale.leads && !locked && !held, load: props.onLoadLeadPrice });
  const times = useFreeTimes({ channelIds: sale.effectiveChannelIds, dates: saleDays(sale), timezone, enabled: suggests });
  useSuggestedTime({ sale, times, enabled: suggests && !locked && !held });
  useListPrice({ sale, enabled: suggests && !locked && !held });
  // The seller is the current user until another one, or nobody, is chosen by hand. While a draft is being picked
  // nothing is filled in: the late default would replace the seller of the draft that is restored in the same moment.
  const pickingDraft = sale.pendingDrafts.length > 0;
  const { assignedMemberId, setAssignedMemberId, fillSeller, sellerChosen, setSellerChosen, dropSellerChoice } = sale;
  const currentMemberId = members.data?.find(member => member.isCurrentUser)?.id;
  useEffect(() => {
    if (open && !pickingDraft && currentMemberId && !assignedMemberId && !sellerChosen) fillSeller(currentMemberId);
  }, [open, pickingDraft, currentMemberId, assignedMemberId, sellerChosen, fillSeller]);
  // Only an owner or an admin may leave a sale without a seller; an older draft of anyone else means themselves.
  const role = useAuth().workspace?.role, sellsAlone = Boolean(role) && role !== "owner" && role !== "admin";
  useEffect(() => {
    if (open && !pickingDraft && sellsAlone && !assignedMemberId && sellerChosen) dropSellerChoice();
  }, [open, pickingDraft, sellsAlone, assignedMemberId, sellerChosen, dropSellerChoice]);

  const { accountManuallySelectedRef, setAccountId } = sale;
  const chooseAccount = (id: string) => { onEdit(); accountManuallySelectedRef.current = true; setAccountId(id); };
  const close = () => { if (background) background.close(); else props.onClose(); };
  const stored = savedSaleDraftRows(savedDrafts), isLocal = (id: string) => sale.pendingDrafts.some(item => item.id === id);
  /** The draft as this window shows it. It is opened like that, so the change is not taken for an answer. */
  const shown = (form: AdSaleModalDraft): AdSaleModalDraft => {
    // Before every placement had its own answer, "no post" was one switch for the whole sale.
    const none = form.postMode === "none", { placements, separate } = restorePosts(form.placements, none);
    // Sales saved before the destination map kept the chosen address on the post alone.
    const clientLink = form.clientLink;
    const urls = { ...clientLink?.urls };
    if (clientLink?.fromPost) for (const item of placements) {
      const id = placementLinkId(clientLink, form.selectedAdvertiserId ?? null, item.key, placements.length);
      if (id && item.managedPostDraft?.creativeLink) urls[id] ??= item.managedPostDraft.creativeLink;
    }
    return { ...form, clientLink: clientLink?.fromPost ? { ...clientLink, urls } : clientLink, placements, postMode: !none && separate ? "individual" : none ? "shared" : form.postMode };
  };
  const resume = (form: AdSaleModalDraft) => {
    originTouchedRef.current = true;
    // Restoring the total switches to one price for all; prices of single placements are answers too.
    if (form.networkPricingMode === "per-placement") sale.networkPricing.setMode("per-placement");
    setEdited(true);
    setViewingSaved(false);
    sale.setPlacements(form.placements);
    setStartAt(!form.advertiserContact && !form.selectedAdvertiserId ? "who" : form.externalSale ? "owner"
      : form.selectedChannelIds.length || form.selectedNetworkId ? "when" : "where");
  };
  const restart = () => { attempt.forget(); setHeld(false); resumedRef.current = ""; setStartAt(undefined); setViewingSaved(false); setEdited(false); sale.createNewDraft();
    originTouchedRef.current = false;
    fillSeller(currentMemberId ?? "");
  };
  // The form's own preview and the title kept in the workspace are English and shared with the classic window.
  const named = (list: typeof sale.pendingDrafts) => list.map(draft => {
    const { form } = draft, count = form.selectedChannelIds.length || form.placements.length;
    return { ...draft, preview: { ...draft.preview, title: form.advertiserContact || t("newSale.draftUntitled"),
      subtitle: form.externalSale ? form.externalChannelOwner || t("newSale.externalChannels") : count ? counted(i18n, "channels", count) : undefined } };
  });
  const drafts: Parameters<typeof StepWindow<AdSaleModalDraft>>[0]["drafts"] = {
    pendingDrafts: named(viewingSaved ? saleDraftRows(sale.pendingDrafts, stored) : sale.pendingDrafts),
    clearCurrentDraft: () => {
      // The window clears the copy of a draft it has just saved, too: that draft goes on waiting for its post.
      if (!savedNow.current) forgetImports(sale.draftId);
      savedNow.current = false;
      sale.clearCurrentDraft();
    },
    createNewDraft: restart,
    continueDraft: draft => {
      const saved = stored.find(item => item.id === draft.id), form = shown(draft.form);
      const savedId = saved?.id ?? draft.form.savedDraftId;
      const key = resumedRef.current = attempt.keyOf(savedId ? [] : [draft.id], savedId, draft.form.checkoutKey, workspaceId);
      setHeld(true);
      void attempt.dealExists(key, workspaceId).then(exists => { if (resumedRef.current === key) setHeld(exists); });
      // The copy in this browser holds what was typed after the last save.
      if (saved && !isLocal(draft.id)) sale.continueSavedDraft({ ...saved, form: { ...form, checkoutKey: key } });
      else { sale.continueDraft({ ...draft, form }); sale.setCheckoutKey(key); }
      resume(form);
    },
    // One row is one draft: its saved copy and the copy in this browser go together.
    deleteDraft: draft => {
      const linked = draft.form.savedDraftId ?? stored.find(item => item.id === draft.id)?.id;
      if (linked) void props.onDeleteSavedDraft?.(linked);
      forgetImports(draft.id);
      if (isLocal(draft.id)) sale.deleteDraft(draft);
    },
  };

  const { recorded, formRef } = attempt;
  useEffect(() => { formRef.current = { draftIds, savedDraftId, draftKey, contact: sale.advertiserContact }; });
  // A deal that got through is no longer a draft, unless the draft was changed after it was sent.
  useEffect(() => {
    for (const { kind, attempt: { key, draftIds: sent, at } } of recorded) {
      if (kind !== "earlier") continue;
      const draft = sale.pendingDrafts.find(item => sent.includes(item.id) && (item.form.checkoutKey ?? key) === key && Date.parse(item.updatedAt) <= at);
      if (draft) { forgetImports(draft.id); sale.deleteDraft(draft); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per answer of the server
  }, [recorded]);

  // The seller's id goes out with the sale: without a name in the list the reason is said, never left out.
  const seller = members.data?.find(item => item.id === assignedMemberId);
  const sellerState = !assignedMemberId || seller ? null : members.isPending || members.isFetching ? "loading" : members.data ? "gone" : "unknown";
  // Left alone and not filled in yet, the seller is the current user: the server puts them there.
  const sellerNote = !assignedMemberId && !sellerChosen ? t("newSale.sellerYou") : sellerState && t(sellerState === "loading" ? "common.loading" : sellerState === "gone" ? "newSale.sellerGone" : "newSale.sellerUnknown");

  const problem = (id: SaleStepId) => {
    if (id === "who" && sellerState === "gone") return t("newSale.problem.seller");
    const key = saleProblem(sale, id);
    if (key === "newSale.problem.quote") return quoteProblem(i18n, sale);
    if (key === "newSale.problem.leadCurrency" || key === "newSale.problem.leadCurrencyUnknown") return t(key, { from: currencyLabel(sale.leadPricing.currency), to: currencyLabel(sale.paymentCurrency) });
    return key && t(key);
  };
  /** Why a placement has no time yet: nobody chose one and no free one could be suggested, or an older draft waits for its time to be confirmed. */
  const timeMissing = () => {
    const open = sale.placements.find(item => isTimeUnanswered(item) || !locked && !held && isTimeOpen(item) && !times.free([item.date]).includes(item.time));
    if (!open) return undefined;
    // While the places are read, that is what the window says; after it the time of the draft is the thing to answer.
    if (!times.pending && sale.placements.some(isTimeUnconfirmed)) return t("newSale.problem.timeDraft");
    return t(times.missing([open.date]) ?? times.missing(saleDays(sale)) ?? "newSale.problem.timeOpen", { days: DAYS_AHEAD });
  };
  const submit = async () => {
    if (creating.current) return false;
    creating.current = true;
    try {
      // The typed client may still be looked up; the sale goes out with the answer, and then the form stays as sent.
      const ready = await search.settle();
      if (!ready.canSubmit) return { message: t("newSale.notReady") };
      setSending(true);
      // A place may have been sold while the window was open, and the server does not check it.
      // The first press may have got through: then its slot is taken by this very sale, so that is asked first and once more.
      const recorded = () => attempt.isRecorded(workspaceId);
      const checked = await recorded() || ready.externalSale || await times.stillFree(ready.placements.filter(isTimeOpen));
      let free = typeof checked === "object" ? checked.available : checked;
      if (free === false && await recorded()) free = true;
      if (free === false) {
        attempt.release(workspaceId);
        if (typeof checked === "object") sale.setPlacements(current => settleOpenTimes(current, checked.freeOn));
      }
      if (!free) return free === false ? { stepId: "when", message: t("newSale.problem.timeGone") } : { message: t("newSale.problem.timeUnchecked") };
      if (!await ready.submit()) return false;
      forgetImports(sale.draftId);
      if (savedDraftId) await props.onDeleteSavedDraft?.(savedDraftId, background?.workspaceId || undefined);
      // The controller closes the window itself, or leaves the reason in `submissionError`.
      return false;
    } catch (error) {
      return { message: error instanceof Error ? error.message : t("newSale.noAnswer") };
    } finally { creating.current = false; setSending(false); }
  };

  const initialContact = props.initialAdvertiser ? advertiserContact(props.initialAdvertiser) : "";
  const dirty = edited ||
    sale.placements.some(item => item.telegramPostId || item.writtenPost || item.postSource || hasPlacementPostContent(item.managedPostDraft)) ||
    sale.advertiserContact.trim() !== initialContact || sale.effectiveChannelIds.some(id => id !== props.initialChannelId) ||
    Boolean(sale.externalChannelOwner || sale.externalAmount || sale.leadPricing.price || sale.leadPricing.count);
  const busy = background ? background.pending : props.busy;
  const summary = saleSummary({ sale, i18n, accounts, channels, networks, timezone,
    initialAdvertiser: props.initialAdvertiser, member: seller, sellerNote, clientLinks: clientLinks.data });
  const step = (id: SaleStepId, content: WindowStep["content"], more: Partial<WindowStep> = {}): WindowStep => ({
    id, content, question: t(`newSale.question.${id}`), review: [{ title: t(`newSale.card.${id}`), rows: summary[id] }], validate: () => problem(id), ...more,
  });
  const steps: WindowStep[] = [
    step("who", <>
      {stored.length > 0 && !savedDraftId && <StepRow avatar={<StepIcon Icon={FileClock} />} title={t("newSale.savedDrafts", { count: stored.length })}
        onClick={() => { setViewingSaved(true); sale.showDraftPicker(); }} />}
      <WhoStep timezone={timezone} workspaceId={workspaceId ?? selectedWorkspace()} sale={sale} search={search} originTouchedRef={originTouchedRef} onEdit={onEdit}
        onSeller={id => { const self = id === SELF_MEMBER; setSellerChosen(!self); onEdit(); setAssignedMemberId(self ? "" : id); }} />
    </>),
    ...(sale.externalSale ? [step("owner", <StepField label={t("newSale.owner")} invalid={!sale.externalChannelOwner.trim()}>
      <input value={sale.externalChannelOwner} maxLength={160} placeholder={t("newSale.ownerPlaceholder")} onChange={event => sale.setExternalChannelOwner(event.target.value)} />
    </StepField>)] : [
      step("where", <WhereStep sale={sale} channels={channels} networks={networks} />, {
        skip: Boolean(props.initialChannelId) && sale.effectiveChannelIds.length > 0,
        nextLabel: sale.effectiveChannelIds.length ? t("newSale.nextWith", { channels: counted(i18n, "channels", sale.effectiveChannelIds.length) }) : undefined,
      }),
      step("when", <WhenStep sale={sale} channels={channels} timezone={timezone} times={times} onEdit={onEdit} />,
        { validate: () => timeMissing() ?? problem("when") }),
    ]),
    // The price comes after the channels in both kinds: they decide its currency.
    ...(sale.leads ? [step("lead", <LeadStep sale={sale} channelPrices={sale.externalSale ? undefined : channelPrices ?? []} load={sale.externalSale ? props.onLoadLeadPrice : undefined} />)] : [step("price", <PriceStep sale={sale} accounts={accounts}
      channels={channels} timezone={timezone} onAccount={chooseAccount} onEdit={onEdit} />,
      sale.externalSale ? { question: t("newSale.question.received") } : undefined)]),
    ...(sale.externalSale ? [] : [step("post", <PostStep sale={sale} bot={askingBot} channels={channels} onEdit={onEdit} workspaceId={background?.workspaceId || selectedWorkspace()} />)]),
  ];

  return <StepWindow<AdSaleModalDraft> open={open} hidden={background ? !background.visible : false} title={t("newSale.title")} steps={steps} drafts={drafts}
    dirty={dirty} onClose={close} startAt={startAt} onSubmit={submit} submitLabel={t(sale.submissionError ? "newSale.retry" : "newSale.submit")}
    submitDisabled={sellerState === "loading" || !sale.financeSkipped && !sale.externalSale && !saleProblem(sale, "when") && !sale.quotePreview.hasResolvedQuote && !sale.quotePreview.errors.length}
    loading={busy} allowCloseWhileLoading={Boolean(background?.pending)}
    readOnlyReason={background?.workspaceId && selectedWorkspace() !== background.workspaceId ? t("newSale.otherWorkspace") : undefined}
    onSaveDraft={props.onSaveDraft && (async () => {
      // The key goes with the draft, so another device sends this sale under it too.
      const checkoutKey = attempt.shareKey(draftIds, savedDraftId, draftKey, workspaceId);
      const from = sale.draftId;
      const id = await props.onSaveDraft?.({ ...sale.currentDraft, checkoutKey }, savedDraftId);
      // The server keeps one draft: a copy here of the one just saved over must stop pointing at it.
      if (from && id) sale.keepDraftAs({ from, to: id, key: checkoutKey, same: savedDraftId === id });
      savedNow.current = true;
    })}
    notice={<>
      {sale.submissionError && <p role="alert" className="mb-3 text-sm text-rose-300">{sale.submissionError}</p>}
      {recorded.map(deal => <div key={deal.attempt.key} role="status" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        {deal.kind === "earlier" && <p>{t("newSale.recorded")}</p>}
        {deal.kind === "earlierNoPost" && <p>{t("newSale.recordedNoPost")}</p>}
        {deal.kind === "earlierChanged" && <p>{t("newSale.recordedBefore")}</p>}
        {deal.saleId && <Link href={saleHref(deal.saleId)} onClick={() => { attempt.forget(); close(); }} className="nx-btn" data-variant="secondary">{t("newSale.openSale")}</Link>}
        {deal.kind === "changed" && <Button variant="secondary" onClick={() => { sale.setCheckoutKey(attempt.startAnother(workspaceId)); sale.setSubmissionError(""); }}>{t("newSale.anotherSale")}</Button>}
      </div>)}
    </>} />;
}
