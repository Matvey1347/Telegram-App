"use client";

import { FileClock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/v2/primitives";
import { forgetOwnPostImports } from "@/hooks/telegram-post-import-poll-coordinator";
import type { TranslationKey } from "@/i18n/catalog";
import { StepField, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { StepWindow, type WindowStep } from "@/components/ui/v2/step-window";
import { workspaceMembersApi, workspacesApi } from "@/lib/api";
import { isAdSaleCheckoutUncertain, startDifferentAdSaleAttempt } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { memberKeys, workspaceKeys } from "@/lib/query-keys";
import { useOptionalBackgroundModal } from "@/providers/background-modal-provider";
import { useI18n } from "@/providers/i18n-provider";
import { advertiserContact } from "../../../crm/crm-client-field";
import { useAdSaleModalController, type AdSaleModalProps } from "../../ad-sale-modal-controller";
import { normalizeAdSaleModalDraft, type AdSaleModalDraft } from "../../ad-sale-modal-draft";
import { isTimeUnanswered } from "../../ad-sale-placement-time";
import { hasPlacementPostContent } from "../../placement-post/placement-post-content";
import { saleImportOwner, useAdSaleSharedPost } from "../../use-ad-sale-shared-post";
import { ClientLinkChoice } from "./client-link-choice";
import { restorePosts } from "./kept-posts";
import { hasStaleCreative } from "../../ad-sale-client-link";
import { PostStep, type PostChoice } from "./post-step";
import { LeadStep, PriceStep } from "./price-step";
import { saleProblem, type SaleStepId } from "./sale-problems";
import { saleSummary } from "./sale-summary";
import { counted } from "./shared";
import { useClientSearch } from "./use-client-search";
import { WhenStep } from "./when-step";
import { WhereStep } from "./where-step";
import { WhoStep } from "./who-step";

const MUTUAL_PAGE = "/ad-campaigns?section=mutual-promotion&create-new=mutual-promotion";
const PAY_LEADS_PAGE = "/ad-sales/sales?create-new=pay-leads";
const selectedWorkspace = () => typeof window === "undefined" ? "" : localStorage.getItem("selected-workspace-id") ?? "";

/** «Продажа рекламы» by steps, over the same controller, drafts and request as the classic window. */
export function NewSaleWizard(props: AdSaleModalProps) {
  const { accounts, channels, networks, workspaceTimezone: timezone, savedDrafts = [], open } = props;
  const i18n = useI18n(), { t } = i18n;
  const router = useRouter();
  const background = useOptionalBackgroundModal();
  const sale = useAdSaleModalController(props, { clientByName: true, timeByDay: true });
  const [choice, setChoice] = useState<PostChoice | null>(null);
  const [savedDraftId, setSavedDraftId] = useState<string>();
  const [viewingSaved, setViewingSaved] = useState(false);
  const [startAt, setStartAt] = useState<SaleStepId>();
  // Answers given over a preselected slot; what the window fills in itself does not count.
  const [edited, setEdited] = useState(false);
  const [timePending, setTimePending] = useState<TranslationKey | null>(null);
  const [sending, setSending] = useState(false);
  const onEdit = () => setEdited(true);
  const originTouchedRef = useRef(false), sellerTouchedRef = useRef(false), creating = useRef(false);
  // A post asked from the bot is waited for on every question, also after "Back": it stays the last choice of the post,
  // because another one can be made only on its own step, and that gives the import up. It fills in the placements as
  // they are when it comes and changes nothing else in them. It belongs to the draft that asked for it: another draft
  // never gets it, it waits until its own one is opened again, and is given up when that one is recorded or deleted.
  const post = useAdSaleSharedPost({
    placements: sale.placements, setPlacements: sale.setPlacements, workspaceId: props.systemBotWorkspaceId, systemBotUsername: props.systemBotUsername, draftId: sale.draftId,
    enabled: open && !sale.externalSale && !sale.pendingDrafts.length, onImported: () => { setChoice("bot"); sale.setPostMode("shared"); },
  });
  const forgetImports = (draftId: string | null) => {
    if (draftId === sale.draftId) post.botFlow.dropImport();
    if (draftId && props.systemBotWorkspaceId) forgetOwnPostImports(props.systemBotWorkspaceId, "single", saleImportOwner(draftId));
  };
  const members = useQuery({ queryKey: memberKeys.membersSelect(), queryFn: () => workspaceMembersApi.select(), enabled: open });
  const workspaces = useQuery({ queryKey: workspaceKeys.workspaces(), queryFn: workspacesApi.list, enabled: open });
  const access = workspaces.data?.find(workspace => workspace.id === selectedWorkspace())?.access;

  useEffect(() => {
    if (!open) return;
    originTouchedRef.current = sellerTouchedRef.current = false;
    // A new opening starts from the first question.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setChoice(null); setStartAt(undefined); setSavedDraftId(undefined); setViewingSaved(false); setEdited(false);
  }, [open, props.initialScheduledAt, props.initialTime]);

  const search = useClientSearch({ sale, onSearch: props.onSearchAdvertisers, originTouchedRef, enabled: open && !sale.pendingDrafts.length, initial: props.initialAdvertiser, frozen: sending });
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
    setChoice(null);
    setEdited(true);
    setViewingSaved(false);
    if (form.postMode !== "none") {
      const kept = restorePosts(form.placements);
      sale.setPlacements(kept.placements);
      sale.setPostMode(kept.separate ? "individual" : form.postMode);
    }
    setStartAt(!form.advertiserContact && !form.selectedAdvertiserId ? "who" : form.externalSale ? "owner"
      : form.selectedChannelIds.length || form.selectedNetworkId ? "when" : "where");
  };
  const restart = () => { setSavedDraftId(undefined); setStartAt(undefined); setViewingSaved(false); setChoice(null); setEdited(false); sale.createNewDraft();
    originTouchedRef.current = sellerTouchedRef.current = false;
    setAssignedMemberId(currentMemberId ?? "");
  };
  // The form's own preview is English and shared with the classic window.
  const named = (list: typeof sale.pendingDrafts) => list.map(draft => ({ ...draft, preview: { ...draft.preview,
    title: draft.form.advertiserContact || t("newSale.draftUntitled"),
    subtitle: draft.form.externalSale ? draft.form.externalChannelOwner || t("newSale.externalChannels")
      : counted(i18n, "channels", draft.form.selectedChannelIds.length || draft.form.placements.length) } }));
  const drafts: Parameters<typeof StepWindow<AdSaleModalDraft>>[0]["drafts"] = {
    pendingDrafts: viewingSaved ? [...named(sale.pendingDrafts), ...stored] : named(sale.pendingDrafts),
    clearCurrentDraft: () => { forgetImports(sale.draftId); sale.clearCurrentDraft(); },
    createNewDraft: restart,
    continueDraft: draft => {
      const saved = stored.find(item => item.id === draft.id);
      setSavedDraftId(saved?.id);
      if (saved) { sale.createNewDraft(); sale.restoreDraft(saved.form); } else sale.continueDraft(draft);
      resume(draft.form);
    },
    deleteDraft: draft => {
      if (stored.some(item => item.id === draft.id)) return void props.onDeleteSavedDraft?.(draft.id);
      forgetImports(draft.id);
      sale.deleteDraft(draft);
    },
  };

  const problem = (id: SaleStepId) => {
    const key = saleProblem(sale, id);
    if (key === "newSale.problem.quote") return sale.quotePreview.errors[0];
    if (key === "newSale.problem.leadCurrency" || key === "newSale.problem.leadCurrencyUnknown") return t(key, { from: sale.leadPricing.currency ?? "", to: sale.paymentCurrency });
    return key && t(key);
  };
  const submit = async () => {
    if (creating.current || isAdSaleCheckoutUncertain()) return false;
    creating.current = true;
    try {
      // The typed client may still be looked up; the sale goes out with the answer, and then the form stays as sent.
      const ready = await search.settle();
      if (!ready.canSubmit) return { message: t("newSale.notReady") };
      setSending(true);
      if (await ready.submit()) {
        forgetImports(sale.draftId);
        if (savedDraftId) await props.onDeleteSavedDraft?.(savedDraftId, background?.workspaceId || undefined);
      }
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
  const uncertain = isAdSaleCheckoutUncertain();
  const postChoice = sale.postMode === "none" ? "later" : choice ?? "ready";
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
        onSeller={id => { sellerTouchedRef.current = true; onEdit(); sale.setAssignedMemberId(id); }}
        onPayLeads={() => { close(); router.push(PAY_LEADS_PAGE); }}
        onMutual={workspaceCan(access, "advertising.create") ? () => { close(); router.push(MUTUAL_PAGE); } : undefined} />
    </>),
    ...(sale.externalSale ? [step("owner", <StepField label={t("newSale.owner")}>
      <input value={sale.externalChannelOwner} maxLength={160} placeholder={t("newSale.ownerPlaceholder")} onChange={event => sale.setExternalChannelOwner(event.target.value)} />
    </StepField>)] : [
      step("where", <WhereStep sale={sale} channels={channels} networks={networks} />, {
        skip: Boolean(props.initialChannelId) && sale.effectiveChannelIds.length > 0,
        nextLabel: sale.effectiveChannelIds.length ? t("newSale.nextWith", { channels: counted(i18n, "channels", sale.effectiveChannelIds.length) }) : undefined,
      }),
      step("when", <WhenStep sale={sale} channels={channels} timezone={timezone}
        onTimePending={setTimePending} onEdit={onEdit} />, { validate: () => sale.placements.some(isTimeUnanswered) ? t(timePending ?? "newSale.problem.timeOpen") : problem("when") }),
    ]),
    // The price comes after the channels in both kinds: they decide its currency.
    ...(sale.leads ? [step("lead", <LeadStep sale={sale} load={props.onLoadLeadPrice}>
      <ClientLinkChoice sale={sale} channels={channels} timezone={timezone} onEdit={onEdit} />
    </LeadStep>)] : [step("price", <PriceStep sale={sale} accounts={accounts}
      channels={channels} timezone={timezone} onAccount={chooseAccount} onEdit={onEdit} />,
      sale.externalSale ? { question: t("newSale.question.received") } : undefined)]),
    ...(sale.externalSale ? [] : [step("post", <PostStep sale={sale} post={post} channels={channels} onCreative={() => setChoice("ready")} workspaceId={background?.workspaceId || selectedWorkspace()}
      bot={{ connected: props.systemBotConnected, username: props.systemBotUsername, workspaceId: props.systemBotWorkspaceId }} />,
      { validate: () => hasStaleCreative(sale) ? t("newSale.creativeStale") : undefined })]),
  ];

  return <StepWindow<AdSaleModalDraft> open={open} hidden={background ? !background.visible : false} title={t("newSale.title")} steps={steps} drafts={drafts}
    dirty={dirty} onClose={close} startAt={startAt} onSubmit={submit} submitLabel={t(sale.submissionError && !uncertain ? "newSale.retry" : "newSale.submit")}
    submitDisabled={uncertain || !sale.financeSkipped && !sale.externalSale && !sale.quotePreview.hasResolvedQuote && !sale.quotePreview.errors.length}
    loading={busy} allowCloseWhileLoading={Boolean(background?.pending)}
    readOnlyReason={background?.workspaceId && selectedWorkspace() !== background.workspaceId ? t("newSale.otherWorkspace") : undefined}
    onSaveDraft={props.onSaveDraft && (async () => { await props.onSaveDraft?.(sale.currentDraft, savedDraftId); })}
    notice={<>
      {uncertain && !busy && <div role="alert" className="mb-3 rounded-2xl bg-amber-950 p-3.5 text-sm text-amber-300">
        <p>{t("adSale.uncertain")}</p>
        <Link href="/ad-sales/sales" onClick={close} className="nx-btn my-2 w-full" data-variant="secondary">{t("adSale.viewSales")}</Link>
        <p>{t("adSale.differentSaleNotice")}</p>
        <Button variant="secondary" className="mt-2 w-full" onClick={() => { startDifferentAdSaleAttempt(); restart(); }}>{t("adSale.differentSale")}</Button>
      </div>}
      {sale.submissionError && <p role="alert" className="mb-3 text-sm text-rose-300">{sale.submissionError}</p>}
    </>} />;
}
