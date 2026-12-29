"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isAxiosError } from "axios";
import { apiErrorMessage } from "@/lib/http/api-client";
import type { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { ModalDraftPicker } from "../modal-draft-picker";
import { ExitDialog } from "./exit-dialog";
import { Button, Modal } from "./primitives";
import { StepRefusal, StepRefusalAttempt } from "./step-parts";

export type StepProblem = { stepId?: string; message: string };

export type StepNavigation = {
  /** The tap itself was the answer: move on without re-reading the form, submit validates it again. */
  advance: () => void;
  goTo: (stepId: string) => void;
};

/** One titled block of the review: rows of a caption and its value. */
export type ReviewBlock = { title: string; icon?: ReactNode; rows: ReadonlyArray<readonly [string, ReactNode]> };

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
  /** Already answered (for example, by the pressed slot): "Next" passes it, "Back" still opens it. */
  skip?: boolean;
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
  submitDisabled?: boolean;
  /** Resolve with no value only on success: the window clears the session and closes.
   *  `false` means the feature already showed the outcome, so the window changes nothing. */
  onSubmit: () => Promise<void | false | StepProblem>;
  /** Stores the draft elsewhere (server). The browser copy is dropped once this resolves. */
  onSaveDraft?: () => Promise<void>;
  /** First question to show, for example after a draft was restored. */
  startAt?: string | null;
  /** Message of the feature itself above every question. */
  notice?: ReactNode;
  loading?: boolean;
  /** The request continues in the background: closing does not ask about the draft. */
  allowCloseWhileLoading?: boolean;
  readOnlyReason?: string;
  /** Closed on screen, but the answers and the current question stay. */
  hidden?: boolean;
};

export function StepWindow<T>(props: Props<T>) {
  const ru = useOptionalI18n()?.locale === "ru";
  if (!props.open) return null;
  const { drafts, title, onClose } = props;
  if (drafts?.pendingDrafts.length) return <Modal open={!props.hidden} title={title} onClose={onClose}>
    <div className="[&_button]:min-h-11 [&_button]:min-w-11">
      <ModalDraftPicker ru={ru} drafts={drafts.pendingDrafts} onContinue={drafts.continueDraft}
        onDelete={drafts.deleteDraft} onCreateNew={drafts.createNewDraft} />
    </div>
  </Modal>;
  if (!props.steps.length) return <Modal open={!props.hidden} stableHeight loading allowCloseWhileLoading title={title} onClose={onClose} />;
  return <Session {...props} />;
}

function StepContent({ content, navigation }: { content: WindowStep["content"]; navigation: StepNavigation }) {
  return typeof content === "function" ? content(navigation) : content;
}

function Progress({ questions, index, onOpen }: { questions: string[]; index: number; onOpen: (position: number) => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  return <div role="group" aria-label={ru ? "Шаги" : "Steps"} className="nx-steps">
    {questions.map((question, i) => <button type="button" key={i} data-on={i <= index || undefined} title={question}
      aria-current={i === index ? "step" : undefined} aria-label={`${ru ? "Шаг" : "Step"} ${i + 1}`} onClick={() => onOpen(i)} />)}
  </div>;
}

function Session<T>({ steps: allSteps, title, onClose, submitLabel, submitDisabled, reviewNote, reviewEnd, drafts, onSubmit, onSaveDraft, dirty,
  startAt, notice, loading, allowCloseWhileLoading, readOnlyReason, hidden }: Props<T>) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [opened, setOpened] = useState<readonly string[]>([]);
  const steps = allSteps.filter(item => !item.later || opened.includes(item.id));
  const [id, setId] = useState<string | null>(startAt === null ? null : startAt ?? steps[0]?.id ?? null);
  const [editing, setEditing] = useState(false);
  const [failure, setError] = useState("");
  // An answer refused by its own check: the reason goes away as soon as the answer is right.
  const [refused, setRefused] = useState(false);
  const [refusalAttempt, setRefusalAttempt] = useState(0);
  const [exiting, setExiting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [storing, setStoring] = useState(false);
  const [draftError, setDraftError] = useState("");
  const submitting = useRef(false);
  const blockedUntil = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const index = id === null ? steps.length : Math.max(0, steps.findIndex(step => step.id === id));
  const step = steps[index];
  const error = refused ? step?.validate?.() : failure, errorId = useId();
  const previousStep = useRef(step?.id);
  const edit = ru ? "Изменить" : "Edit", add = ru ? "Добавить" : "Add";
  const review = ru ? "Всё верно?" : "Review", question = step?.question ?? review;

  useLayoutEffect(() => {
    if (previousStep.current !== step?.id) {
      previousStep.current = step?.id;
      blockedUntil.current = performance.now() + 350;
    }
    heading.current?.focus({ preventScroll: true });
    if (!failure && !refused) heading.current?.parentElement?.scrollTo?.(0, 0);
  }, [step?.id, failure, refused]);

  /** iOS may deliver a double tap as two clicks: the second must not answer the question that has just appeared. */
  function isEcho() {
    return performance.now() < blockedUntil.current;
  }

  function go(target?: WindowStep, fromReview = false) {
    if (target?.later) setOpened(current => current.includes(target.id) ? current : [...current, target.id]);
    setId(target?.id ?? null);
    setEditing(fromReview);
    setError("");
    setRefused(false);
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
      if (message) { showProblem({ stepId: item.id, message: "" }); setRefusalAttempt(n => n + 1); return setRefused(true); }
    }
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      const problem = await onSubmit();
      if (problem === false) return;
      if (problem) return showProblem(problem);
      drafts?.clearCurrentDraft();
      onClose();
    } catch (cause) {
      const reason = isAxiosError(cause) ? apiErrorMessage(cause) : cause instanceof Error ? cause.message : "";
      setError(reason || (ru ? "Не удалось сохранить. Попробуй ещё раз." : "Could not save. Try again."));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  function next() {
    if (step.validate?.()) { setRefusalAttempt(n => n + 1); return setRefused(true); }
    forward();
  }

  function forward() {
    go(editing ? undefined : steps.slice(index + 1).find(item => !item.skip));
  }

  /** A progress bar opens any question, but never jumps over an earlier one that still lacks its answer. */
  function jump(position: number) {
    const missing = position > index ? steps.slice(0, position).find(item => item.validate?.()) : undefined;
    go(missing ?? steps[position]);
    if (missing) setRefusalAttempt(n => n + 1);
    setRefused(!!missing);
  }

  const navigation: StepNavigation = { advance: forward, goTo: stepId => go(allSteps.find(item => item.id === stepId)) };

  async function saveDraft() {
    if (!onSaveDraft) return onClose();
    setStoring(true);
    setDraftError("");
    try {
      await onSaveDraft();
      drafts?.clearCurrentDraft();
      onClose();
    } catch {
      setDraftError(ru ? "Не удалось сохранить черновик. Попробуй ещё раз." : "Could not save the draft. Try again.");
    } finally {
      setStoring(false);
    }
  }

  const busy = saving || loading;
  const close = () => dirty && !(busy && allowCloseWhileLoading) ? setExiting(true) : onClose();

  return <>
    <Modal open={!hidden} stableHeight loading={busy} allowCloseWhileLoading={allowCloseWhileLoading} readOnlyReason={readOnlyReason}
      title={title} onClose={close}
      headerAction={<span className="nx-count">{index + 1} {ru ? "из" : "of"} {steps.length + 1}</span>}
      footer={<>
      {error && <p id={errorId} role="alert" className="mb-2 rounded-xl bg-rose-950 px-3.5 py-2.5 text-sm text-rose-300">{error}</p>}
      <div className="flex gap-2.5">
        {(index > 0 || editing) && <Button variant="secondary" onClick={() => go(editing ? undefined : steps[index - 1])}>
          {ru ? "Назад" : "Back"}
        </Button>}
        <Button className="flex-1" loading={busy} disabled={!step && submitDisabled} onClick={event => {
          if (isEcho() || event.detail > 1) return;
          if (step) next();
          else void submit();
        }}>
          {step ? editing ? (ru ? "Готово" : "Done") : step.nextLabel ?? (ru ? "Далее" : "Next") : submitLabel}
        </Button>
      </div></>}>
      <Progress questions={[...steps.map(item => item.question), review]} index={index} onOpen={jump} />
      <h3 ref={heading} tabIndex={-1} className="mb-3 mt-1 text-2xl font-[640] leading-tight tracking-[-.04em] outline-none">{question}</h3>
      {notice}
      {step ? <div key={step.id} onClickCapture={event => {
        if (isEcho()) event.stopPropagation();
      }}><StepRefusal value={refused && error ? errorId : null}><StepRefusalAttempt value={refusalAttempt}><StepContent content={step.content} navigation={navigation} /></StepRefusalAttempt></StepRefusal></div> : <>
        <StepContent content={reviewNote} navigation={{ ...navigation, goTo: stepId => go(allSteps.find(item => item.id === stepId), true) }} />
        {allSteps.map(item => {
          const waiting = item.later && !opened.includes(item.id), action = waiting ? add : edit;
          const button = (subject: string) => <button type="button" className="min-h-11 min-w-11 shrink-0 text-sm font-[560] text-blue-300"
            aria-label={`${action} ${subject}`} onClick={() => go(item, true)}>{action}</button>;
          if (item.review) return item.review.map((block, i) => <section key={item.id + i} className="nx-review">
            <header>{block.icon ? <div className="flex min-w-0 items-center gap-2">{block.icon}<b>{block.title}</b></div> : <b>{block.title}</b>}{button(block.title)}</header>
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
    <ExitDialog open={exiting && !hidden} drafts={!!drafts} loading={storing} error={draftError} onSave={() => void saveDraft()}
      onStay={() => setExiting(false)} onDiscard={() => { drafts?.clearCurrentDraft(); onClose(); }} />
  </>;
}
