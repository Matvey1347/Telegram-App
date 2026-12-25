"use client";
import { isAxiosError } from "axios";
import { forwardRef, useImperativeHandle, useState } from "react";
import { RotateCw, Sparkles, X } from "lucide-react";
import type { CrmCopilotDraft } from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { CrmCopilotDraftEditor } from "./crm-copilot-draft";
import { CrmProofreadEditor } from "./crm-proofread-editor";
import { useCrmCopilot } from "./use-crm-copilot";
import { useUiText } from "@/i18n/ui-text";

export type CrmCopilotHandle = { review: (id: string, text: string) => void; activate: (text?: string) => void };
function failureMessage(draft: CrmCopilotDraft) {
  const warnings = draft.warnings.join(" ");
  if (draft.warnings.includes("AI_CAPACITY_EXHAUSTED"))
    return "Too many AI requests at once. Try again later.";
  if (/POLICY|PERMISSION|ACCESS|PROCESSING/.test(warnings))
    return "AI is unavailable: check access to this workspace and client.";
  if (/BUDGET|LIMIT/.test(warnings))
    return "AI limit reached. See AI Usage for details.";
  if (/AUTH|KEY/.test(warnings))
    return "Could not connect to AI. An administrator needs to check the service key.";
  if (/RATE/.test(warnings))
    return "The AI service is busy. Try generating the reply a bit later.";
  return "Could not generate a reply. You can request it again with a new generation.";
}
export const CrmCopilot = forwardRef<
  CrmCopilotHandle,
  {
    workspaceId: string;
    conversationId: string;
    contactId: string | null;
    canSend: boolean;
    compactTrigger?: boolean;
    onInsert: (draft: CrmCopilotDraft) => void;
    onInsertCandidate?: (draft: CrmCopilotDraft) => void;
    onCorrect?: (original: string, result: string) => boolean;
  }
>(function CrmCopilot(
  { workspaceId, conversationId, contactId, canSend, onInsert, onInsertCandidate, onCorrect, compactTrigger = false },
  ref,
) {
  const tx = useUiText();
  const copilot = useCrmCopilot(workspaceId, conversationId, contactId);
  const [sourceText, setSourceText] = useState("");
  const [requested, setRequested] = useState(false);
  const [proofreading, setProofreading] = useState(false);
  const [review, setReview] = useState<{ id: string; text: string } | null>(
    null,
  );
  const items = copilot.drafts.data?.items ?? [];
  const selected = review
    ? items.find((item) => item.id === review.id)
    : items[0];
  const ready =
    selected &&
    ["READY", "REVIEW_REQUIRED", "APPROVED", "STALE"].includes(
      selected.status,
    ) &&
    !!selected.text;
  const uncertain =
    selected && ["UNKNOWN", "GENERATING"].includes(selected.status);
  const generate = () => {
    setRequested(true);
    setReview(null);
    void copilot.generate();
  };
  const generationError = copilot.generation.error;
  const processingDenied = isAxiosError<{ message?: string }>(generationError)
    && generationError.response?.status === 403
    && generationError.response.data?.message === "COPILOT_PROCESSING_BASIS_REQUIRED";
  const receiptUncertain = copilot.generation.isError && !processingDenied;
  const recoveryRequired = Boolean(uncertain || receiptUncertain);
  const checkGeneration = () => {
    setRequested(true);
    copilot.setOpen(true);
    if (receiptUncertain && copilot.canRetry)
      void copilot.generate(true);
    else void copilot.drafts.refetch();
  };
  useImperativeHandle(ref, () => ({
    review: (id, text) => { copilot.update.reset(); setRequested(false); setProofreading(false); setReview({ id, text }); copilot.setOpen(true); },
    activate: (text = "") => {
      if (!canSend || copilot.generation.isPending || copilot.update.isPending || (recoveryRequired && copilot.drafts.isFetching)) return;
      if (compactTrigger) {
        copilot.update.reset();
        setRequested(false);
        setSourceText(text);
        setReview(null);
        setProofreading(false);
        copilot.setOpen(true);
      } else if (recoveryRequired) checkGeneration(); else generate();
    },
  }));
  const dismiss = () => { copilot.cancel(); copilot.setOpen(false); };
  const showRequestFeedback = !compactTrigger || requested;
  const retryIcon = recoveryRequired || Boolean(ready && compactTrigger);
  const assertionRejected = isAxiosError<{ message?: string }>(copilot.update.error)
    && copilot.update.error.response?.data?.message === "COPILOT_UNVERIFIED_ASSERTIONS";
  const editor = (
    <section
      aria-label={tx("AI Sales Copilot")}
      className={compactTrigger ? "space-y-3" : "min-h-0 shrink overflow-hidden border-t border-neutral-800 bg-blue-950/10 px-3 py-2"}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={
            !canSend ||
            copilot.generation.isPending ||
            copilot.update.isPending ||
            (recoveryRequired && copilot.drafts.isFetching)
          }
          onClick={() => { setProofreading(false); if (recoveryRequired) checkGeneration(); else generate(); }}
          className="!min-h-9 text-xs"
        >
          {retryIcon ? <RotateCw size={15} aria-hidden /> : <Sparkles size={15} aria-hidden />}
          {copilot.generation.isPending
            ? tx("Generating reply…")
            : recoveryRequired
              ? tx("Check generation")
              : ready && compactTrigger ? tx("Regenerate reply") : tx("Generate reply")}
        </Button>
        {compactTrigger && onCorrect && sourceText.trim() ? (
          <Button variant="secondary" disabled={copilot.generation.isPending || copilot.update.isPending}
            aria-pressed={proofreading} onClick={() => setProofreading(true)}>{tx("Fix mistakes")}</Button>
        ) : null}
        {!compactTrigger && (!copilot.open ? (
          <span className="text-xs text-neutral-500">
            {recoveryRequired
              ? tx("The previous request is not confirmed yet")
              : tx("AI takes the chat and the client into account")}
          </span>
        ) : (
          <button
            type="button"
            aria-label={tx("Hide AI reply")}
            title={tx("Hide AI reply")}
            className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded text-neutral-400 hover:bg-neutral-800 focus-visible:ring-2 focus-visible:ring-blue-500"
            onClick={() => { copilot.cancel(); copilot.setOpen(false); }}
          >
            <X size={16} />
          </button>
        ))}
      </div>
      {proofreading && onCorrect ? (
        <CrmProofreadEditor conversationId={conversationId} workspaceId={workspaceId} source={sourceText}
          onApply={(result) => {
            if (!onCorrect(sourceText, result)) return false;
            dismiss();
            return true;
          }} />
      ) : copilot.open ? (
        <div className={compactTrigger ? "space-y-3" : "mt-2 max-h-[24dvh] space-y-2 overflow-y-auto overscroll-contain"}>
          {copilot.generation.isPending ? (
            <p role="status" className="text-xs text-neutral-400">
              {tx("Preparing a personal reply from the context…")}
            </p>
          ) : null}
          {!copilot.generation.isPending && ready ? (
            <CrmCopilotDraftEditor
              key={`${selected.id}:${selected.revision}:${review?.text ?? ""}`}
              draft={selected}
              compact={compactTrigger}
              approving={Boolean(review)}
              initialText={review?.text}
              pending={copilot.update.isPending}
              contextChanged={copilot.changed}
              canSend={canSend}
              onPatch={async (draft, action, text) => {
                const result = await copilot.patch(draft, action, text);
                if (result) setReview(null);
                return result;
              }}
              onInsert={(draft) => { onInsert(draft); if (compactTrigger) dismiss(); }}
              onInsertCandidate={onInsertCandidate && ((draft) => {
                onInsertCandidate(draft);
                dismiss();
              })}
            />
          ) : null}
          {!copilot.generation.isPending && showRequestFeedback && selected?.status === "FAILED" ? (
            <p role="alert" className="text-xs text-amber-200">
              {tx(failureMessage(selected))}
            </p>
          ) : null}
          {!copilot.generation.isPending && selected?.status === "DISCARDED" ? (
            <p role="status" className="text-xs text-neutral-400">
              {tx("This rating will be used in the next generation.")}
            </p>
          ) : null}
          {!copilot.generation.isPending && showRequestFeedback && uncertain ? (
            <div role="status" className="space-y-2 text-xs text-amber-200">
              <p>
                {tx("The reply is still being prepared or is not confirmed. Check the saved result before generating again.")}
              </p>
              <Button
                variant="secondary"
                onClick={() => void copilot.drafts.refetch()}
                disabled={copilot.drafts.isFetching}
              >
                {tx("Check result")}
              </Button>
            </div>
          ) : null}
          {showRequestFeedback && processingDenied ? (
            <p role="alert" className="text-xs text-amber-200">
              {tx("AI processing of this chat is not allowed. Once an administrator allows it, press “Generate reply” again.")}
            </p>
          ) : null}
          {showRequestFeedback && receiptUncertain ? (
            <div role="alert" className="space-y-2 text-xs text-amber-200">
              <p>
                {tx("Could not get the request result. Check it first so you do not pay for another generation.")}
              </p>
              <Button
                variant="secondary"
                disabled={copilot.generation.isPending || !copilot.canRetry}
                onClick={() => void copilot.generate(true)}
              >
                <RotateCw size={14} aria-hidden />
                {tx("Check request")}
              </Button>
            </div>
          ) : null}
          {copilot.update.isError ? (
            <p role="alert" className="text-xs text-amber-200">
              {assertionRejected
                ? tx("Clarify the unconfirmed terms in the text before sending.")
                : tx("Could not use the reply. The chat, terms or access rights may have changed.")}
            </p>
          ) : null}
          {copilot.drafts.isError && !selected ? (
            <p role="alert" className="text-xs text-amber-200">
              {tx("Could not load saved replies. Regular messaging is available.")}
            </p>
          ) : null}
          {review && !selected && !copilot.drafts.isLoading ? (
            <p role="alert" className="text-xs text-amber-200">
              {tx("This reply is unavailable or outdated. Save your text and generate a new one.")}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
  return compactTrigger
    ? <Modal open={copilot.open} onClose={dismiss} title={tx("AI editor")} size="md" loading={copilot.update.isPending} titleIcon={<Sparkles size={18} />}>
        {editor}
      </Modal>
    : editor;
});
