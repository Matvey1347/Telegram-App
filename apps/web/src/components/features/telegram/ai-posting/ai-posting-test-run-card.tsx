"use client";

import type { AiPostingWatermarkPreviewSettings } from "./ai-posting-watermark-preview";
import { useState } from "react";
import type {
  ResolvedEmoji,
  TelegramCustomEmojiPackSummary,
} from "@telegram-system/shared";
import { CheckCircle2, CircleX, Clock3, ImageOff, Loader2 } from "lucide-react";
import { Button, Card, StatusPill } from "@/components/ui/primitives";
import { useAppearance } from "@/providers/appearance-provider";
import { AiPostingRunProgress } from "./ai-posting-run-progress";
import { AiPostingTestConsoleError } from "./ai-posting-test-console-error";
import {
  money,
  subscriptionNote,
  totalCost,
  type TestRun,
} from "./ai-posting-test-console-model";
import { AiPostingDictation } from "./ai-posting-dictation";
import { AiPostingFeedbackSuggestion } from "./ai-posting-feedback-suggestion";
import { AiPostingPublicationCarousel } from "./ai-posting-publication-carousel";
import { useUiLocale, useUiText } from "@/i18n/ui-text";

type ReviewAction =
  | "approve"
  | "reject"
  | "edit"
  | "save"
  | "regenerate-text"
  | "regenerate-image";
type ActionInput = {
  run: TestRun;
  index: number;
  action: ReviewAction;
  value?: string;
};

export function AiPostingTestRunCard({
  run,
  historyNavigation,
  onStop,
  stopPending,
  channelId,
  channelTitle,
  captionLengthMax,
  messageLengthMax,
  channelPhotoUrl,
  watermarkPreview,
  customEmojiPacks,
  categoryIcons,
  preferenceIcons,
  edits,
  textFeedback,
  imageFeedback,
  ruleFeedback,
  suggestPending,
  confirmPending,
  retryPending,
  pendingAction,
  actionPending,
  isSaved,
  hasUnsavedText,
  onTextChange,
  onTextFeedbackChange,
  onImageFeedbackChange,
  onAction,
  onRegenerateFailure,
  onRememberImageRule,
  onRuleFeedbackChange,
  onSuggestRule,
  onConfirmSuggestion,
}: {
  run: TestRun;
  historyNavigation?: Parameters<typeof AiPostingPublicationCarousel>[0]["historyNavigation"];
  onStop?: () => void;
  stopPending?: boolean;
  channelId?: string;
  channelTitle: string;
  captionLengthMax?: number;
  messageLengthMax?: number;
  channelPhotoUrl?: string | null;
  watermarkPreview?: AiPostingWatermarkPreviewSettings;
  customEmojiPacks?: TelegramCustomEmojiPackSummary[];
  categoryIcons?: Record<string, ResolvedEmoji>;
  preferenceIcons?: Record<string, ResolvedEmoji>;
  edits: Record<string, string>;
  textFeedback: Record<string, string>;
  imageFeedback: Record<string, string>;
  ruleFeedback: string;
  suggestPending: boolean;
  confirmPending: boolean;
  retryPending: boolean;
  actionPending: boolean;
  pendingAction?: { runId: string; index: number; action: string };
  isSaved: Parameters<typeof AiPostingPublicationCarousel>[0]["isSaved"];
  hasUnsavedText: Parameters<
    typeof AiPostingPublicationCarousel
  >[0]["hasUnsavedText"];
  onTextChange: (key: string, value: string) => void;
  onTextFeedbackChange: (key: string, value: string) => void;
  onImageFeedbackChange: (key: string, value: string) => void;
  onAction: (input: ActionInput) => void;
  onRegenerateFailure: (run: TestRun, failureIndex: number) => void;
  onRememberImageRule?: (value: string) => Promise<void>;
  onRuleFeedbackChange: (value: string) => void;
  onSuggestRule: () => void;
  onConfirmSuggestion: (suggestionId: string) => void;
}) {
  const tx = useUiText();
  const locale = useUiLocale();
  const [editsOpen, setEditsOpen] = useState(false);
  // The new design has no run totals and no written corrections.
  const v2 = useAppearance().appearance.design === "v2";
  const running = run.status === "RUNNING" || run.status === "SYNCING";
  const searchIncomplete = run.status === "PARTIAL" && run.failures.length > 0 &&
    run.failures.every(({ code }) => code === "AI_POSTING_IMAGE_SEARCH_EXHAUSTED");
  return (
    <Card className={running ? "space-y-4 border-blue-900! bg-blue-950/20!" : "space-y-4 bg-neutral-900/40"}>
      <header className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="flex items-center gap-2">
          <Clock3 size={15} />
          <strong>{new Date(run.createdAt).toLocaleString(locale)}</strong>
        </div>
        {running ? (
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-blue-800 bg-blue-950 px-2.5 py-0.5 text-xs font-medium text-blue-200">
            <Loader2 size={14} aria-hidden="true" className="motion-safe:animate-spin" />
            {run.status === "SYNCING" ? tx("Loading the result") : tx("Running")}
          </span>
        ) : run.status === "INTERRUPTED" ? (
          <span className="ml-auto rounded-full border border-amber-800 bg-amber-950 px-2.5 py-0.5 text-xs text-amber-200">
            {tx("Run interrupted")}
          </span>
        ) : run.status === "CANCELED" ? (
          <StatusPill value={tx("Stopped")} />
        ) : run.status.toUpperCase() === "COMPLETED" ? (
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-emerald-800 bg-emerald-950 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
            <CheckCircle2 size={14} aria-hidden="true" />
            {tx("Completed")}
          </span>
        ) : searchIncomplete ? (
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-amber-800 bg-amber-950 px-2.5 py-0.5 text-xs font-medium text-amber-300">
            <ImageOff size={14} aria-hidden="true" />
            {v2 ? tx("Media not found") : tx("Media must be prepared again")}
          </span>
        ) : (
          ["FAILED", "PARTIAL"].includes(run.status.toUpperCase()) ? (
            <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-rose-800 bg-rose-950 px-2.5 py-0.5 text-xs font-medium text-rose-300">
              <CircleX size={14} aria-hidden="true" />
              {run.status.toUpperCase() === "PARTIAL" ? tx("Partial") : tx("Failed")}
            </span>
          ) : (
            <StatusPill value={run.status.toLowerCase()} />
          )
        )}
      </header>

      {running && run.progress && <AiPostingRunProgress progress={run.progress} active />}
      {run.status === "FAILED" && run.failures.some(({ code }) => code === "AI_DISABLED") && (
        <AiPostingTestConsoleError code="AI_DISABLED" />
      )}
      {run.status === "RUNNING" && onStop && (
        <Button type="button" variant="secondary" disabled={stopPending} onClick={onStop}>
          {stopPending ? tx("Stopping…") : tx("Stop the run")}
        </Button>
      )}
      {(historyNavigation || (!running && run.status !== "CANCELED") || run.publications.length > 0) && <AiPostingPublicationCarousel
        key={run.id}
        run={run}
        historyNavigation={historyNavigation}
        channelTitle={channelTitle}
        captionLengthMax={captionLengthMax}
        messageLengthMax={messageLengthMax}
        channelId={channelId}
        channelPhotoUrl={channelPhotoUrl}
        watermarkPreview={watermarkPreview}
        customEmojiPacks={customEmojiPacks}
        categoryIcons={categoryIcons}
        preferenceIcons={preferenceIcons}
        retryPending={retryPending}
        onRegenerateFailure={onRegenerateFailure}
        editsOpen={editsOpen}
        onToggleEdits={() => setEditsOpen((open) => !open)}
        edits={edits}
        textFeedback={textFeedback}
        imageFeedback={imageFeedback}
        pending={actionPending}
        pendingAction={pendingAction}
        isSaved={isSaved}
        hasUnsavedText={hasUnsavedText}
        onTextChange={onTextChange}
        onTextFeedbackChange={onTextFeedbackChange}
        onImageFeedbackChange={onImageFeedbackChange}
        onAction={onAction}
        onRememberImageRule={onRememberImageRule}
      />}

      {!v2 && !running && <RunCosts run={run} />}
      {!v2 && !running && (editsOpen || run.publications.length === 0) && (
        <div className="space-y-3 border-t border-neutral-800 pt-3">
          <AiPostingDictation
            label={tx("What should change in the editorial rules?")}
            value={ruleFeedback}
            disabled={suggestPending}
            onChange={onRuleFeedbackChange}
            placeholder={tx("For example: fewer opening phrases, more practical examples")}
          />
          <Button
            variant="secondary"
            disabled={suggestPending || !ruleFeedback.trim()}
            onClick={onSuggestRule}
          >
            {tx("Suggest a change to the rules")}
          </Button>
          {(run.feedback ?? [])
            .filter((item) => item.status === "PENDING_CONFIRMATION")
            .map((item) => (
              <AiPostingFeedbackSuggestion
                key={item.id}
                item={item}
                pending={confirmPending}
                onConfirm={() => onConfirmSuggestion(item.id)}
              />
            ))}
        </div>
      )}
    </Card>
  );
}


function RunCosts({ run }: { run: TestRun }) {
  const tx = useUiText();
  const total = totalCost({
    planning: run.planningCost ?? null,
    text: run.textCost ?? null,
    image: run.imageCost ?? null,
    review: run.reviewCost ?? null,
  });
  const count = run.requestedCount ?? run.progress?.count;
  return (
    <footer className="flex flex-wrap gap-x-4 gap-y-2 border-t border-neutral-800 pt-3 text-xs text-neutral-400">
      <strong className="text-neutral-200">
        {tx("Total for the run")}{count ? ` (${tx("posts: {count}", { count })})` : ""}: {total === null ? tx("some costs are not confirmed") : `${money(total)}${subscriptionNote(run.operations ?? (run.publications ?? []).flatMap(({ operations }) => operations), tx)}`}
      </strong>
      <span>{tx("Planning:")} {money(run.planningCost)}</span>
      <span>{tx("Text:")} {money(run.textCost)}</span>
      <span>{tx("Media:")} {money(run.imageCost)}</span>
      <span>{tx("Reviews:")} {money(run.reviewCost)}</span>
    </footer>
  );
}
