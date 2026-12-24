"use client";

import { FileClock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { StepField, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { StepWindow, type WindowStep } from "@/components/ui/v2/step-window";
import { workspaceMembersApi } from "@/lib/api";
import { isAdSaleCheckoutUncertain } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { currencyLabel } from "@/lib/features/finance/currency-label";
import { memberKeys } from "@/lib/query-keys";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useI18n } from "@/providers/i18n-provider";
import { advertiserContact } from "../../../crm/crm-client-field";
import { useAdSaleModalController, type AdSaleModalProps } from "../../ad-sale-modal-controller";
import { normalizeAdSaleModalDraft, type AdSaleModalDraft } from "../../ad-sale-modal-draft";
import { isTimeOpen, isTimeUnanswered } from "../../ad-sale-placement-time";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import { useAdSaleSharedPost } from "../../use-ad-sale-shared-post";
import { PostStep, postChoiceOf, type PostChoice } from "./post-step";
import { LeadStep, PriceStep } from "./price-step";
import { saleProblem, type SaleStepId } from "./sale-problems";
import { saleSummary } from "./sale-summary";
import { counted } from "./shared";
import { saleHref, useCheckoutAttempt } from "./use-checkout-attempt";
import { useClientSearch } from "./use-client-search";
import { DAYS_AHEAD, saleDays, useFreeTimes, useSuggestedTime } from "./use-free-times";
import { isTypedTotal, useListPrice } from "./use-list-price";
import { WhenStep } from "./when-step";
import { WhereStep } from "./where-step";
import { WhoStep } from "./who-step";

const selectedWorkspace = () => typeof window === "undefined" ? "" : localStorage.getItem("selected-workspace-id") ?? "";

/** «Продажа рекламы» by steps, over the same controller, drafts and request as the classic window. */
export function NewSaleWizard(props: AdSaleModalProps) {
  const { accounts, channels, networks, workspaceTimezone: timezone, savedDrafts = [], open } = props;
  const i18n = useI18n(), { t } = i18n;
  const background = useOptionalBackgroundModal(), router = useRouter();
  const attempt = useCheckoutAttempt(props);
  const sale = useAdSaleModalController({ ...props, onSubmit: attempt.onSubmit }, { clientByName: true, timeByDay: true, ownTotal: true });
  const [choice, setChoice] = useState<PostChoice | null>(null);
  const [savedDraftId, setSavedDraftId] = useState<string>();
  const [viewingSaved, setViewingSaved] = useState(false);
  const [startAt, setStartAt] = useState<SaleStepId>();
  // Answers given over a preselected slot; what the window fills in itself does not count.
  const [edited, setEdited] = useState(false);
  const [sending, setSending] = useState(false);
  const onEdit = () => setEdited(true);
  const originTouchedRef = useRef(false), sellerTouchedRef = useRef(false), dayTouchedRef = useRef(false), priceTouchedRef = useRef(false), creating = useRef(false);
  const post = useAdSaleSharedPost({
    placements: sale.placements, setPlacements: sale.setPlacements, workspaceId: props.systemBotWorkspaceId, systemBotUsername: props.systemBotUsername,
    enabled: open && !sale.externalSale && !sale.pendingDrafts.length, onImported: () => { setChoice("bot"); sale.setPostMode("shared"); },
  });
  const members = useQuery({ queryKey: memberKeys.membersSelect(), queryFn: () => workspaceMembersApi.select(), enabled: open });

  useEffect(() => {
    if (!open) return;
    originTouchedRef.current = sellerTouchedRef.current = priceTouchedRef.current = false;
    dayTouchedRef.current = Boolean(props.initialScheduledAt);
    // A new opening starts from the first question.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setChoice(null); setStartAt(undefined); setSavedDraftId(undefined); setViewingSaved(false); setEdited(false);
  }, [open, props.initialScheduledAt, props.initialTime]);

  const search = useClientSearch({ sale, onSearch: props.onSearchAdvertisers, originTouchedRef, enabled: open && !sale.pendingDrafts.length, initial: props.initialAdvertiser, frozen: sending });
  const suggests = open && !sale.externalSale && !sale.pendingDrafts.length;
  // What was sent, or may have been, stays as it is: a repeat under the same key has to be the same sale.
  const locked = sending || isAdSaleCheckoutUncertain();
  const times = useFreeTimes({ channelIds: sale.effectiveChannelIds, dates: saleDays(sale), timezone, enabled: suggests });
  useSuggestedTime({ sale, times, dayTouchedRef, enabled: suggests && !locked });
  useListPrice({ sale, priceTouchedRef, enabled: suggests });
  // The seller is the current user until another one, or nobody, is chosen by hand.
  const { assignedMemberId, setAssignedMemberId } = sale;
  const currentMemberId = members.data?.find(member => member.isCurrentUser)?.id;
  useEffect(() => {
    if (open && currentMemberId && !assignedMemberId && !sellerTouchedRef.current) setAssignedMemberId(currentMemberId);
  }, [open, currentMemberId, assignedMemberId, setAssignedMemberId]);

  const { accountManuallySelectedRef, setAccountId } = sale;
  const chooseAccount = (id: string) => { onEdit(); accountManuallySelectedRef.current = true; setAccountId(id); };
  const close = () => { if (background) background.close(); else props.onClose(); };
  const stored = savedDrafts.flatMap(draft => {
    const form = normalizeAdSaleModalDraft(draft.payload);
    return form ? [{ id: draft.id, createdAt: draft.createdAt, updatedAt: draft.updatedAt, schemaVersion: 1, form, preview: { title: draft.title ?? undefined } }] : [];
  });
  const resume = (form: AdSaleModalDraft) => {
    // A draft keeps every answer it has, "nobody" as the seller too.
    originTouchedRef.current = sellerTouchedRef.current = true;
    // Today with a suggested time may move on once that time is gone; any other day was chosen.
    dayTouchedRef.current = form.placements.some(item => !isTimeOpen(item) || item.date > times.today);
    priceTouchedRef.current = isTypedTotal(form);
    setChoice(null);
    setEdited(true);
    setViewingSaved(false);
    setStartAt(!form.advertiserContact && !form.selectedAdvertiserId ? "who" : form.externalSale ? "owner"
      : form.selectedChannelIds.length || form.selectedNetworkId ? "when" : "where");
  };
  const restart = () => { setSavedDraftId(undefined); setStartAt(undefined); setViewingSaved(false); setChoice(null); setEdited(false); sale.createNewDraft();
    originTouchedRef.current = sellerTouchedRef.current = priceTouchedRef.current = false;
    dayTouchedRef.current = Boolean(props.initialScheduledAt);
    setAssignedMemberId(currentMemberId ?? "");
  };
  // The form's own preview is English and shared with the classic window.
  const named = (list: typeof sale.pendingDrafts) => list.map(draft => ({ ...draft, preview: { ...draft.preview,
    title: draft.form.advertiserContact || t("newSale.draftUntitled"),
    subtitle: draft.form.externalSale ? draft.form.externalChannelOwner || t("newSale.externalChannels")
      : counted(i18n, "channels", draft.form.selectedChannelIds.length || draft.form.placements.length) } }));
  const drafts: Parameters<typeof StepWindow<AdSaleModalDraft>>[0]["drafts"] = {
    pendingDrafts: viewingSaved ? [...named(sale.pendingDrafts), ...stored] : named(sale.pendingDrafts),
    clearCurrentDraft: sale.clearCurrentDraft,
    createNewDraft: restart,
    continueDraft: draft => {
      const saved = stored.find(item => item.id === draft.id);
      setSavedDraftId(saved?.id);
      if (saved) { sale.createNewDraft(); sale.restoreDraft(saved.form); } else sale.continueDraft(draft);
      resume(draft.form);
    },
    deleteDraft: draft => stored.some(item => item.id === draft.id) ? void props.onDeleteSavedDraft?.(draft.id) : sale.deleteDraft(draft),
  };

  // A deal that got through is no longer a draft. When its form is already open again, the deal takes its place.
  const { recorded, forget, draftIdsRef } = attempt;
  useEffect(() => { draftIdsRef.current = [sale.currentDraftId, savedDraftId].filter(id => id !== undefined); });
  useEffect(() => {
    if (!recorded?.draftIds.length) return;
    const saved = savedDrafts.find(draft => recorded.draftIds.includes(draft.id)), local = sale.pendingDrafts.find(draft => recorded.draftIds.includes(draft.id));
    if (saved) void props.onDeleteSavedDraft?.(saved.id);
    if (local) sale.deleteDraft(local);
    else if (!sale.pendingDrafts.length && draftIdsRef.current.some(id => recorded.draftIds.includes(id))) {
      sale.clearCurrentDraft();
      close();
      router.push(saleHref(recorded.saleId));
      forget();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per answer of the server
  }, [recorded]);

  const problem = (id: SaleStepId) => {
    const key = saleProblem(sale, id);
    if (key === "newSale.problem.quote") return sale.quotePreview.errors[0];
    if (key === "newSale.problem.leadCurrency" || key === "newSale.problem.leadCurrencyUnknown") return t(key, { from: currencyLabel(sale.leadPricing.currency, i18n.locale), to: currencyLabel(sale.paymentCurrency, i18n.locale) });
    return key && t(key);
  };
  /** Why a placement has no time yet: nobody chose one and no free one could be suggested. */
  const timeMissing = () => {
    const open = sale.placements.find(item => isTimeUnanswered(item) || !locked && isTimeOpen(item) && !times.free([item.date]).includes(item.time));
    return open && t(times.missing([open.date]) ?? times.missing(saleDays(sale)) ?? "newSale.problem.timeOpen", { days: DAYS_AHEAD });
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
      if (!ready.externalSale && !isAdSaleCheckoutUncertain() && !await times.stillFree(ready.placements.filter(isTimeOpen))) return { stepId: "when", message: t("newSale.problem.timeGone") };
      if (await ready.submit() && savedDraftId) await props.onDeleteSavedDraft?.(savedDraftId, background?.workspaceId || undefined);
      // The controller closes the window itself, or leaves the reason in `submissionError`.
      return false;
    } finally { creating.current = false; setSending(false); }
  };

  const initialContact = props.initialAdvertiser ? advertiserContact(props.initialAdvertiser) : "";
  const dirty = edited || post.draftHasContent ||
    sale.placements.some(item => item.telegramPostId || item.writtenPost || hasPlacementPostContent(item.managedPostDraft)) ||
    sale.advertiserContact.trim() !== initialContact || sale.effectiveChannelIds.some(id => id !== props.initialChannelId) ||
    Boolean(sale.externalChannelOwner || sale.externalAmount || sale.leadPricing.price || sale.leadPricing.count);
  const busy = background ? background.pending : props.busy;
  const postChoice = choice ?? postChoiceOf(sale);
  const member = members.data?.find(item => item.id === sale.assignedMemberId)?.user.name;
  const summary = saleSummary({ sale, i18n, accounts, channels, networks, timezone, choice: postChoice,
    initialAdvertiser: props.initialAdvertiser, member });
  const step = (id: SaleStepId, content: WindowStep["content"], more: Partial<WindowStep> = {}): WindowStep => ({
    id, content, question: t(`newSale.question.${id}`), review: [{ title: t(`newSale.card.${id}`), rows: summary[id] }], validate: () => problem(id), ...more,
  });
  const steps: WindowStep[] = [
    step("who", <>
      {stored.length > 0 && !savedDraftId && <StepRow avatar={<StepIcon Icon={FileClock} />} title={t("newSale.savedDrafts", { count: stored.length })}
        onClick={() => { setViewingSaved(true); sale.showDraftPicker(); }} />}
      <WhoStep sale={sale} search={search} originTouchedRef={originTouchedRef} onEdit={onEdit}
        onSeller={id => { sellerTouchedRef.current = true; onEdit(); sale.setAssignedMemberId(id); }} />
    </>),
    ...(sale.externalSale ? [step("owner", <StepField label={t("newSale.owner")} invalid={!sale.externalChannelOwner.trim()}>
      <input value={sale.externalChannelOwner} maxLength={160} placeholder={t("newSale.ownerPlaceholder")} onChange={event => sale.setExternalChannelOwner(event.target.value)} />
    </StepField>)] : [
      step("where", <WhereStep sale={sale} channels={channels} networks={networks} />, {
        skip: Boolean(props.initialChannelId) && sale.effectiveChannelIds.length > 0,
        nextLabel: sale.effectiveChannelIds.length ? t("newSale.nextWith", { channels: counted(i18n, "channels", sale.effectiveChannelIds.length) }) : undefined,
      }),
      step("when", <WhenStep sale={sale} channels={channels} timezone={timezone} times={times} dayTouchedRef={dayTouchedRef} onEdit={onEdit} />,
        { validate: () => timeMissing() ?? problem("when") }),
    ]),
    // The price comes after the channels in both kinds: they decide its currency.
    ...(sale.leads ? [step("lead", <LeadStep sale={sale} load={props.onLoadLeadPrice} />)] : [step("price", <PriceStep sale={sale} accounts={accounts}
      channels={channels} timezone={timezone} onAccount={chooseAccount} priceTouchedRef={priceTouchedRef} onEdit={onEdit} />,
      sale.externalSale ? { question: t("newSale.question.received") } : undefined)]),
    ...(sale.externalSale ? [] : [step("post", <PostStep sale={sale} post={post} channels={channels} choice={postChoice} onChoice={setChoice}
      bot={{ connected: props.systemBotConnected, username: props.systemBotUsername, workspaceId: props.systemBotWorkspaceId }} />)]),
  ];

  return <StepWindow<AdSaleModalDraft> open={open} hidden={background ? !background.visible : false} title={t("newSale.title")} steps={steps} drafts={drafts}
    dirty={dirty} onClose={close} startAt={startAt} onSubmit={submit} submitLabel={t(sale.submissionError ? "newSale.retry" : "newSale.submit")}
    submitDisabled={!sale.financeSkipped && !sale.externalSale && !saleProblem(sale, "when") && !sale.quotePreview.hasResolvedQuote && !sale.quotePreview.errors.length}
    loading={busy} allowCloseWhileLoading={Boolean(background?.pending)}
    readOnlyReason={background?.workspaceId && selectedWorkspace() !== background.workspaceId ? t("newSale.otherWorkspace") : undefined}
    onSaveDraft={props.onSaveDraft && (async () => { await props.onSaveDraft?.(sale.currentDraft, savedDraftId); })}
    notice={<>
      {attempt.recorded && <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <p>{t("newSale.recorded")}</p>
        <Link href={saleHref(attempt.recorded.saleId)} onClick={() => { attempt.forget(); close(); }} className="nx-btn" data-variant="secondary">{t("newSale.openSale")}</Link>
      </div>}
      {sale.submissionError && <p role="alert" className="mb-3 text-sm text-rose-300">{sale.submissionError}</p>}
    </>} />;
}
