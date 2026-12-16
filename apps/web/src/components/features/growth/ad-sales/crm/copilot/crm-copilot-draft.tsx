"use client";
import { useState } from "react";
import { Check, ThumbsDown } from "lucide-react";
import type {
  CrmCopilotDraft,
  CrmCopilotDraftPatch,
} from "@telegram-system/shared";
import { Button, Textarea } from "@/components/ui/primitives";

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
        aria-label="AI suggested message"
        rows={3}
        maxLength={3000}
        value={text}
        disabled={pending || using || blocked}
        onChange={(event) => setText(event.target.value)}
        className="max-h-36 resize-y text-sm"
      />
      {!compact && reviewRequired ? (
        <p role="status" className="text-xs text-amber-200">
          Проверьте цену и условия в тексте: неподтверждённые суммы нужно убрать
          или уточнить.
        </p>
      ) : null}
      {(!compact || approving) && stale ? (
        <p role="status" className="text-xs text-amber-200">
          Переписка или условия изменились. Сгенерируйте новый ответ.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          loading={using || pending}
          disabled={cannotUse}
          onClick={() => void handleUseText()}
        >
          <Check size={15} aria-hidden />
          {approving ? "Одобрить для отправки" : compact ? "Заменить черновик" : "Использовать"}
        </Button>
        {!compact && <Button
          variant="secondary"
          disabled={pending || using || blocked}
          onClick={() => setExplaining(true)}
        >
          <ThumbsDown size={15} aria-hidden />
          Не подходит
        </Button>}
        {!compact && <span className="text-xs text-neutral-500">
          Текст можно изменить. Отправка — вашей кнопкой Send.
        </span>}
      </div>
      {explaining ? <div className="space-y-2">
        <Textarea aria-label="Что не так с ответом" rows={2} maxLength={1000} value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="Что исправить в следующем ответе?" />
        <Button variant="secondary" disabled={pending || using || !feedback.trim()} onClick={() => void onPatch(draft, "DISCARD", `[MANAGER_FEEDBACK] ${feedback.trim()}`)}>Сохранить замечание</Button>
        <Button variant="secondary" disabled={pending || using} onClick={() => void onPatch(draft, "DISCARD")}>Отклонить без замечания</Button>
      </div> : null}
    </div>
  );
}
