"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isAxiosError } from "axios";
import { apiErrorMessage } from "@/lib/http/api-client";
import type { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { ModalDraftPicker } from "../modal-draft-picker";
import { Button, Modal } from "./primitives";

export type StepProblem = { stepId?: string; message: string };

export type StepNavigation = {
  /** The tap itself was the answer: move on without re-reading the form, submit validates it again. */
  advance: () => void;
  goTo: (stepId: string) => void;
};

/** One titled block of the review: rows of a caption and its value. */
export type ReviewBlock = { title: string; rows: ReadonlyArray<readonly [string, ReactNode]> };

export type WindowStep = {
  id: string;
  question: string;
  /** Controlled by the feature's existing form hook. */
  content: ReactNode | ((navigation: StepNavigation) => ReactNode);
  summary?: ReactNode;
  /** Replaces the question and summary of this step on the review. */
  review?: readonly ReviewBlock[];
  /** Can wait: skipped until opened with "Add" on the review. */
  later?: boolean;
  /** Overrides "Next", for example "Next: 3 channels". */
  nextLabel?: string;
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
  /** Shown above the review: what will not work and where to fix it. */
  reviewNote?: WindowStep["content"];
  /** Shown below the review, for example a preview of the post. */
  reviewEnd?: ReactNode;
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
  if (!props.steps.length) return <Modal open stableHeight loading allowCloseWhileLoading title={title} onClose={onClose} />;
  return <Session {...props} />;
}

function StepContent({ content, navigation }: { content: WindowStep["content"]; navigation: StepNavigation }) {
  return typeof content === "function" ? content(navigation) : content;
}

function Session<T>({ steps: allSteps, title, onClose, submitLabel, reviewNote, reviewEnd, drafts, onSubmit, dirty }: Props<T>) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [opened, setOpened] = useState<readonly string[]>([]);
  const steps = allSteps.filter(item => !item.later || opened.includes(item.id));
  const [id, setId] = useState<string | null>(steps[0]?.id ?? null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [exiting, setExiting] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const blockedUntil = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const index = id === null ? steps.length : Math.max(0, steps.findIndex(step => step.id === id));
  const step = steps[index];
  const previousStep = useRef(step?.id);
  const edit = ru ? "Изменить" : "Edit", add = ru ? "Добавить" : "Add";
  const exitTitle = drafts ? (ru ? "Сохранить черновик?" : "Save draft?") : (ru ? "Отменить изменения?" : "Discard changes?");
  const discard = drafts ? (ru ? "Удалить черновик" : "Delete draft") : (ru ? "Отменить изменения" : "Discard changes");
  const question = step?.question ?? (ru ? "Всё верно?" : "Review");

  useLayoutEffect(() => {
    if (previousStep.current !== step?.id) {
      previousStep.current = step?.id;
      blockedUntil.current = performance.now() + 350;
    }
    heading.current?.focus({ preventScroll: true });
    if (!error) heading.current?.parentElement?.scrollTo?.(0, 0);
  }, [step?.id, error]);

  /** iOS may deliver a double tap as two clicks: the second must not answer the question that has just appeared. */
  function isEcho() {
    return performance.now() < blockedUntil.current;
  }

  function go(target?: WindowStep, fromReview = false) {
    if (target?.later) setOpened(current => current.includes(target.id) ? current : [...current, target.id]);
    setId(target?.id ?? null);
    setEditing(fromReview);
    setError("");
  }

  function showProblem(problem: StepProblem) {
    const target = allSteps.find(item => item.id === problem.stepId);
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
    forward();
  }

  function forward() {
    go(editing ? undefined : steps[index + 1]);
  }

  const navigation: StepNavigation = { advance: forward, goTo: stepId => go(allSteps.find(item => item.id === stepId)) };

  return <>
    <Modal open stableHeight loading={saving} title={title} onClose={() => dirty ? setExiting(true) : onClose()}
      headerAction={<span className="nx-count">{index + 1} {ru ? "из" : "of"} {steps.length + 1}</span>}
      footer={<>
      {error && <p role="alert" className="mb-2 rounded-xl bg-rose-950 px-3.5 py-2.5 text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2.5">
        {(index > 0 || editing) && <Button variant="secondary" onClick={() => go(editing ? undefined : steps[index - 1])}>
          {ru ? "Назад" : "Back"}
        </Button>}
        <Button className="flex-1" loading={saving} onClick={event => {
          if (isEcho() || event.detail > 1) return;
          if (step) next();
          else void submit();
        }}>
          {step ? editing ? (ru ? "Готово" : "Done") : step.nextLabel ?? (ru ? "Далее" : "Next") : submitLabel}
        </Button>
      </div></>}>
      <div role="group" aria-label={ru ? "Шаги" : "Steps"} className="nx-steps">
        {[...steps, null].map((item, i) => <button type="button" key={item ? "step-" + item.id : "review"}
          data-on={i <= index || undefined} disabled={i >= index} aria-current={i === index ? "step" : undefined}
          aria-label={`${ru ? "Шаг" : "Step"} ${i + 1}`} onClick={() => go(item ?? undefined)} />)}
      </div>
      <h3 ref={heading} tabIndex={-1} className="mb-3 mt-1 text-2xl font-[640] leading-tight tracking-[-.04em] outline-none">{question}</h3>
      {step ? <div key={step.id} onClickCapture={event => {
        if (isEcho()) event.stopPropagation();
      }}><StepContent content={step.content} navigation={navigation} /></div> : <>
        <StepContent content={reviewNote} navigation={{ ...navigation, goTo: stepId => go(allSteps.find(item => item.id === stepId), true) }} />
        {allSteps.map(item => {
          const waiting = item.later && !opened.includes(item.id), action = waiting ? add : edit;
          const button = (subject: string) => <button type="button" className="min-h-11 min-w-11 shrink-0 text-sm font-[560] text-blue-300"
            aria-label={`${action} ${subject}`} onClick={() => go(item, true)}>{action}</button>;
          if (item.review) return item.review.map((block, i) => <section key={item.id + i} className="nx-review">
            <header><b>{block.title}</b>{button(block.title)}</header>
            {block.rows.map(([caption, value], row) => <div key={row}><span>{caption}</span><span>{value}</span></div>)}
          </section>);
          return <div key={item.id} className="flex items-center justify-between gap-3 border-b border-neutral-800 py-3">
            <div className="min-w-0 wrap-anywhere">
              <div className="text-[13px] text-neutral-500">{item.question}</div>
              <div className="text-[15px] font-[640]">{item.summary}</div>
            </div>
            {button(item.question)}
          </div>;
        })}
        {reviewEnd}
      </>}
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
