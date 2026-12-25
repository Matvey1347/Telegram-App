"use client";
import { useState } from "react";
import { Check, ThumbsDown } from "lucide-react";
import type {
  CrmCopilotDraft,
  CrmCopilotDraftPatch,
} from "@telegram-system/shared";
import { Button, Textarea } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

export function CrmCopilotDraftEditor({
  draft,
  initialText,
  onPatch,
  onInsert,
  onInsertCandidate,
  approving = false,
  pending,
  contextChanged,
  canSend,
  compact = false,
}: {
  draft: CrmCopilotDraft;
  initialText?: string;
  onPatch: (
    draft: CrmCopilotDraft,
    action: CrmCopilotDraftPatch["action"],
    text?: string,
  ) => Promise<CrmCopilotDraft | undefined>;
  onInsert: (draft: CrmCopilotDraft) => void;
  onInsertCandidate?: (draft: CrmCopilotDraft) => void;
  approving?: boolean;
  pending: boolean;
  contextChanged: boolean;
  canSend: boolean;
  compact?: boolean;
}) {
  const tx = useUiText();
  const [text, setText] = useState(initialText ?? draft.text);
  const [using, setUsing] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [feedback, setFeedback] = useState("");
  const stale = contextChanged || draft.status === "STALE";
  const reviewRequired =
    draft.status === "REVIEW_REQUIRED" ||
    draft.warnings.some((warning) =>
      /PRICE|PRICING|FINANCIAL|ASSERTION|CLAIM/.test(warning),
    );
  const blocked =
    !draft.canEdit ||
    !["READY", "REVIEW_REQUIRED", "APPROVED", "STALE"].includes(draft.status);
  const useCandidate = compact && !approving && !!onInsertCandidate;
  const cannotUse = using || pending || blocked || (!useCandidate && stale) || !canSend || !text.trim();
  const handleUseText = async () => {
    if (cannotUse) return;
    if (useCandidate) {
      onInsertCandidate({ ...draft, text });
      return;
    }
    setUsing(true);
    try {
      const approved = await onPatch(draft, "APPROVE", text.trim());
      if (approved?.status === "APPROVED") onInsert(approved);
    } finally {
      setUsing(false);
    }
  };
  return (
    <div className="space-y-2">
      <Textarea
        aria-label={tx("AI suggested message")}
        rows={3}
        maxLength={3000}
        value={text}
        disabled={pending || using || blocked}
        onChange={(event) => setText(event.target.value)}
        className="max-h-36 resize-y text-sm"
      />
      {!compact && reviewRequired ? (
        <p role="status" className="text-xs text-amber-200">
          {tx("Check the price and terms in the text: remove or clarify unconfirmed amounts.")}
        </p>
      ) : null}
      {(!compact || approving) && stale ? (
        <p role="status" className="text-xs text-amber-200">
          {tx("The chat or terms have changed. Generate a new reply.")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          loading={using || pending}
          disabled={cannotUse}
          onClick={() => void handleUseText()}
        >
          <Check size={15} aria-hidden />
          {approving ? tx("Approve for sending") : compact ? tx("Replace draft") : tx("Use")}
        </Button>
        {!compact && <Button
          variant="secondary"
          disabled={pending || using || blocked}
          onClick={() => setExplaining(true)}
        >
          <ThumbsDown size={15} aria-hidden />
          {tx("Not suitable")}
        </Button>}
        {!compact && <span className="text-xs text-neutral-500">
          {tx("You can edit the text. Sending is done with your Send button.")}
        </span>}
      </div>
      {explaining ? <div className="space-y-2">
        <Textarea aria-label={tx("What is wrong with the reply")} rows={2} maxLength={1000} value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder={tx("What should the next reply fix?")} />
        <Button variant="secondary" disabled={pending || using || !feedback.trim()} onClick={() => void onPatch(draft, "DISCARD", `[MANAGER_FEEDBACK] ${feedback.trim()}`)}>{tx("Save feedback")}</Button>
        <Button variant="secondary" disabled={pending || using} onClick={() => void onPatch(draft, "DISCARD")}>{tx("Reject without feedback")}</Button>
      </div> : null}
    </div>
  );
}
