"use client";
import { forwardRef, useImperativeHandle, useState } from "react";
import { RotateCw, Sparkles, X } from "lucide-react";
import type { CrmCopilotDraft } from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { CrmCopilotDraftEditor } from "./crm-copilot-draft";
import { CrmProofreadEditor } from "./crm-proofread-editor";
import { useCrmCopilot } from "./use-crm-copilot";

export type CrmCopilotHandle = { review: (id: string, text: string) => void; activate: (text?: string) => void };
function failureMessage(draft: CrmCopilotDraft) {
  const warnings = draft.warnings.join(" ");
  if (/POLICY|PERMISSION|ACCESS|PROCESSING/.test(warnings))
    return "ИИ недоступен: проверьте доступ к этому workspace и клиенту.";
  if (/BUDGET|LIMIT/.test(warnings))
    return "Достигнут лимит ИИ. Подробности — в статистике AI Usage.";
  if (/AUTH|KEY/.test(warnings))
    return "Не удалось подключиться к ИИ. Администратору нужно проверить ключ сервиса.";
  if (/RATE/.test(warnings))
    return "Сервис ИИ занят. Попробуйте сгенерировать ответ немного позже.";
  return "Не удалось сгенерировать ответ. Можно повторить запрос новой кнопкой генерации.";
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
    onCorrect?: (original: string, result: string) => boolean;
  }
>(function CrmCopilot(
  { workspaceId, conversationId, contactId, canSend, onInsert, onCorrect, compactTrigger = false },
  ref,
) {
  const copilot = useCrmCopilot(workspaceId, conversationId, contactId);
  const [sourceText, setSourceText] = useState("");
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
    setReview(null);
    void copilot.generate();
  };
  const recoveryRequired = Boolean(uncertain || copilot.generation.isError);
  const checkGeneration = () => {
    copilot.setOpen(true);
    if (copilot.generation.isError && copilot.canRetry)
      void copilot.generate(true);
    else void copilot.drafts.refetch();
  };
  useImperativeHandle(ref, () => ({
    review: (id, text) => { setProofreading(false); setReview({ id, text }); copilot.setOpen(true); },
    activate: (text = "") => {
      if (!canSend || copilot.generation.isPending || copilot.update.isPending || (recoveryRequired && copilot.drafts.isFetching)) return;
      if (compactTrigger) {
        setSourceText(text);
        setReview(null);
        setProofreading(false);
        copilot.setOpen(true);
      } else if (recoveryRequired) checkGeneration(); else generate();
    },
  }));
  const dismiss = () => { copilot.cancel(); copilot.setOpen(false); };
  const editor = (
    <section
      aria-label="AI Sales Copilot"
      className={compactTrigger ? "space-y-3" : "min-h-0 shrink overflow-hidden border-t border-neutral-800 bg-blue-950/10 px-3 py-2"}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          disabled={
            !canSend ||
            copilot.generation.isPending ||
            copilot.update.isPending ||
            (recoveryRequired && copilot.drafts.isFetching)
          }
          onClick={() => { setProofreading(false); if (recoveryRequired) checkGeneration(); else generate(); }}
          className="!min-h-9 text-xs"
        >
          <Sparkles size={15} aria-hidden />
          {copilot.generation.isPending
            ? "Генерирую ответ…"
            : recoveryRequired
              ? "Проверить генерацию"
              : ready && compactTrigger ? "Перегенерировать ответ" : "Сгенерировать ответ"}
        </Button>
        {compactTrigger && onCorrect && sourceText.trim() ? (
          <Button variant="secondary" disabled={copilot.generation.isPending || copilot.update.isPending}
            aria-pressed={proofreading} onClick={() => setProofreading(true)}>Исправить ошибки</Button>
        ) : null}
        {!compactTrigger && (!copilot.open ? (
          <span className="text-xs text-neutral-500">
            {recoveryRequired
              ? "Результат предыдущего запроса ещё не подтверждён"
              : "ИИ учитывает переписку и клиента"}
          </span>
        ) : (
          <button
            type="button"
            aria-label="Скрыть ответ ИИ"
            title="Скрыть ответ ИИ"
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
              Готовлю персональный ответ по контексту…
            </p>
          ) : null}
          {!copilot.generation.isPending && ready ? (
            <CrmCopilotDraftEditor
              key={`${selected.id}:${selected.revision}:${review?.text ?? ""}`}
              draft={selected}
              compact={compactTrigger}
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
            />
          ) : null}
          {!copilot.generation.isPending && selected?.status === "FAILED" ? (
            <p role="alert" className="text-xs text-amber-200">
              {failureMessage(selected)}
            </p>
          ) : null}
          {!copilot.generation.isPending && selected?.status === "DISCARDED" ? (
            <p role="status" className="text-xs text-neutral-400">
              Учтём эту оценку при следующей генерации.
            </p>
          ) : null}
          {!copilot.generation.isPending && uncertain ? (
            <div role="status" className="space-y-2 text-xs text-amber-200">
              <p>
                Ответ ещё готовится или его результат не подтверждён. Проверьте
                сохранённый результат перед новой генерацией.
              </p>
              <Button
                variant="secondary"
                onClick={() => void copilot.drafts.refetch()}
                disabled={copilot.drafts.isFetching}
              >
                Проверить результат
              </Button>
            </div>
          ) : null}
          {copilot.generation.isError ? (
            <div role="alert" className="space-y-2 text-xs text-amber-200">
              <p>
                Не удалось получить результат запроса. Сначала проверьте его,
                чтобы не оплачивать повторную генерацию.
              </p>
              <Button
                variant="secondary"
                disabled={copilot.generation.isPending || !copilot.canRetry}
                onClick={() => void copilot.generate(true)}
              >
                <RotateCw size={14} aria-hidden />
                Проверить запрос
              </Button>
            </div>
          ) : null}
          {copilot.update.isError ? (
            <p role="alert" className="text-xs text-amber-200">
              Не удалось использовать ответ. Возможно, изменились переписка,
              условия или права доступа.
            </p>
          ) : null}
          {copilot.drafts.isError && !selected ? (
            <p role="alert" className="text-xs text-amber-200">
              Не удалось загрузить сохранённые ответы. Обычная переписка
              доступна.
            </p>
          ) : null}
          {review && !selected && !copilot.drafts.isLoading ? (
            <p role="alert" className="text-xs text-amber-200">
              Этот ответ недоступен или устарел. Сохраните ваш текст и
              сгенерируйте новый вариант.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
  return compactTrigger
    ? <Modal open={copilot.open} onClose={dismiss} title="AI-редактор" size="md" titleIcon={<Sparkles size={18} />}>
        {editor}
      </Modal>
    : editor;
});
