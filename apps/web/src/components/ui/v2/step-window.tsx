"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isAxiosError } from "axios";
import { apiErrorMessage } from "@/lib/http/api-client";
import type { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { ModalDraftPicker } from "../modal-draft-picker";
import { Button, Modal } from "./primitives";

export type StepProblem = { stepId?: string; message: string };

export type WindowStep = {
  id: string;
  question: string;
  /** Controlled by the feature's existing form hook. */
  content: ReactNode;
  summary: ReactNode;
  validate?: () => string | null | undefined;
};

type Props<T> = {
  open: boolean;
  title: string;
  steps: readonly WindowStep[];
  /** Pass null when the feature has disabled drafts (for example, on edit). */
  drafts: null | Pick<ReturnType<typeof useWorkspaceModalDrafts<T>>,
    "pendingDrafts" | "continueDraft" | "deleteDraft" | "createNewDraft" | "clearCurrentDraft">;
  /** Set false for a clean form, using the same meaningfulness rule as the hook. */
  dirty: boolean;
  onClose: () => void;
  submitLabel: string;
  /** Resolve with no value only on success. The window then clears the session and closes. */
  onSubmit: () => Promise<void | StepProblem>;
};

export function StepWindow<T>(props: Props<T>) {
  if (!props.open) return null;
  const { drafts, title, onClose } = props;
  if (drafts?.pendingDrafts.length) return <Modal open title={title} onClose={onClose}>
    <div className="[&_button]:min-h-11 [&_button]:min-w-11">
      <ModalDraftPicker drafts={drafts.pendingDrafts} onContinue={drafts.continueDraft}
        onDelete={drafts.deleteDraft} onCreateNew={drafts.createNewDraft} />
    </div>
  </Modal>;
  if (!props.steps.length) return <Modal open loading allowCloseWhileLoading title={title} onClose={onClose} />;
  return <Session {...props} />;
}

function Session<T>({ steps, title, onClose, submitLabel, drafts, onSubmit, dirty }: Props<T>) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [id, setId] = useState<string | null>(steps[0]?.id ?? null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [exiting, setExiting] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const lastTap = useRef(-Infinity);
  const heading = useRef<HTMLHeadingElement>(null);
  const index = id === null ? steps.length : Math.max(0, steps.findIndex(step => step.id === id));
  const step = steps[index];
  const edit = ru ? "Изменить" : "Edit";
  const exitTitle = drafts ? (ru ? "Сохранить черновик?" : "Save draft?") : (ru ? "Отменить изменения?" : "Discard changes?");
  const discard = drafts ? (ru ? "Удалить черновик" : "Delete draft") : (ru ? "Отменить изменения" : "Discard changes");
  const question = step?.question ?? (ru ? "Проверьте данные" : "Review");

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.parentElement?.scrollTo?.(0, 0);
  }, [step?.id, error]);

  function go(target?: WindowStep, fromReview = false) {
    setId(target?.id ?? null);
    setEditing(fromReview);
    setError("");
  }

  function showProblem(problem: StepProblem) {
    const target = steps.find(item => item.id === problem.stepId);
    go(target, !!target);
    setError(problem.message);
  }

  async function submit() {
    if (submitting.current) return;
    for (const item of steps) {
      const message = item.validate?.();
      if (message) return showProblem({ stepId: item.id, message });
    }
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      const problem = await onSubmit();
      if (problem) return showProblem(problem);
      drafts?.clearCurrentDraft();
      onClose();
    } catch (failure) {
      const reason = isAxiosError(failure) ? apiErrorMessage(failure) : failure instanceof Error ? failure.message : "";
      setError(reason || (ru ? "Не удалось сохранить. Повторите попытку." : "Could not save. Try again."));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  function next() {
    const message = step.validate?.();
    if (message) return setError(message);
    go(editing ? undefined : steps[index + 1]);
  }

  return <>
    <Modal open stableHeight loading={saving} title={title} onClose={() => dirty ? setExiting(true) : onClose()}
      headerAction={<span className="ml-auto shrink-0 text-[13px] text-neutral-500">{index + 1} / {steps.length + 1}</span>}
      footer={<div className="flex gap-3">
        {(index > 0 || editing) && <Button variant="secondary" onClick={() => go(editing ? undefined : steps[index - 1])}>
          {ru ? "Назад" : "Back"}
        </Button>}
        <Button className="flex-1" loading={saving} onClick={event => {
          // A second click lands on the same button after its action changes.
          if (event.detail > 1) return;
          const native = event.nativeEvent;
          if ("pointerType" in native && native.pointerType === "touch") {
            if (event.timeStamp - lastTap.current < 350) return;
            lastTap.current = event.timeStamp;
          }
          if (step) next();
          else void submit();
        }}>
          {step ? (ru ? "Далее" : "Next") : submitLabel}
        </Button>
      </div>}>
      <div role="progressbar" aria-label={title} aria-valuenow={index + 1} aria-valuemax={steps.length + 1} className="flex gap-1">
        {[...steps, null].map((item, i) => <span key={item ? "step-" + item.id : "review"}
          className={`h-1 flex-1 rounded-full ${i <= index ? "bg-blue-600" : "bg-neutral-800"}`} />)}
      </div>
      <h3 ref={heading} tabIndex={-1} className="my-4 text-2xl font-[640] tracking-[-.04em] outline-none">{question}</h3>
      {error && <p role="alert" className="mb-3 text-sm text-rose-300">{error}</p>}
      {step ? <div key={step.id}>{step.content}</div> : steps.map(item =>
        <div key={item.id} className="flex items-center justify-between gap-3 border-b border-neutral-800 py-3">
          <div className="min-w-0 wrap-anywhere">
            <div className="text-[13px] text-neutral-500">{item.question}</div>
            <div className="text-[15px] font-[640]">{item.summary}</div>
          </div>
          <button type="button" className="min-h-11 min-w-11 shrink-0 text-sm text-blue-300"
            aria-label={`${edit} ${item.question}`} onClick={() => go(item, true)}>{edit}</button>
        </div>)}
    </Modal>
    <Modal open={exiting} title={exitTitle}
      closeLabel={ru ? "Назад" : "Back"} onClose={() => setExiting(false)}>
      <div className="grid gap-3">
        {/* useWorkspaceModalDrafts already autosaves every meaningful change. */}
        {drafts && <Button onClick={onClose}>{ru ? "Сохранить черновик" : "Save draft"}</Button>}
        <Button variant="secondary" onClick={() => setExiting(false)}>{ru ? "Продолжить" : "Continue editing"}</Button>
        <Button variant="danger" onClick={() => { drafts?.clearCurrentDraft(); onClose(); }}>
          {discard}
        </Button>
      </div>
    </Modal>
  </>;
}
