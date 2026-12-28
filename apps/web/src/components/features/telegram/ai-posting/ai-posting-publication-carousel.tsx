"use client";

import { canRetryTelegramAiPostingText, isTelegramAiPostingEmptyTextFailure, telegramAiPostingRunSlots } from "@telegram-system/shared";
import { AiPostingWatermarkPreview, type AiPostingWatermarkPreviewSettings } from "./ai-posting-watermark-preview";
import { fingerprintAiPostingSource, useAiPostingWatermarkRender } from "./use-ai-posting-watermark-render";
import type {
  ResolvedEmoji,
  TelegramCustomEmojiPackSummary,
} from "@telegram-system/shared";
import { telegramPreviewPlainText } from "../telegram/telegram-post-preview-markup";
import { api } from "@/lib/api";
import { useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  ImagePlus,
  RotateCw,
  Save,
  ThumbsDown,
  ThumbsUp,
  WandSparkles,
} from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button } from "@/components/ui/primitives";
import { useAppearance } from "@/providers/appearance-provider";
import { TelegramPostSendToBotButton } from "@/components/features/telegram/telegram/telegram-post-send-to-bot-button";
import { AiPostingDictation } from "./ai-posting-dictation";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import {
  failedPublicationCost,
  failureMessage,
  failureStageLabel,
  mediaReadiness,
  money,
  type Publication,
  type TestRun,
} from "./ai-posting-test-console-model";

import { AiPostingPublicationCosts } from "./ai-posting-publication-costs";
import { useUiText } from "@/i18n/ui-text";

const v2MediaFailureMessage: Record<string, string> = {
  AI_BUDGET_RATE_LIMITED: "Too many AI requests in a minute.",
  AI_POSTING_IMAGE_REFERENCE_UNAVAILABLE: "Could not load the references of the chosen preference.",
  AI_POSTING_IMAGE_AVATAR_UNAVAILABLE: "Could not load the channel picture for the image.",
  AI_POSTING_IMAGE_DUPLICATE: "The channel has already used this image.",
  AI_POSTING_IMAGE_STORAGE_UPLOAD_FAILED: "Could not upload the image to the B2 storage.",
};

type ReviewAction =
  | "approve"
  | "reject"
  | "edit"
  | "save"
  | "regenerate-text"
  | "regenerate-image";

export function AiPostingPublicationCarousel({
  run,
  historyNavigation,
  channelId,
  channelTitle,
  captionLengthMax,
  messageLengthMax,
  channelPhotoUrl,
  watermarkPreview,
  customEmojiPacks,
  categoryIcons,
  preferenceIcons,
  retryPending,
  onRegenerateFailure,
  editsOpen,
  onToggleEdits,
  edits,
  textFeedback,
  imageFeedback,
  pending,
  pendingAction,
  isSaved,
  hasUnsavedText,
  onTextChange,
  onTextFeedbackChange,
  onImageFeedbackChange,
  onAction,
  onRememberImageRule,
}: {
  run: TestRun;
  historyNavigation?: { slotIndex: number; index: number; count: number; onChange: (index: number) => void };
  channelId?: string;
  channelTitle: string;
  captionLengthMax?: number;
  messageLengthMax?: number;
  channelPhotoUrl?: string | null;
  watermarkPreview?: AiPostingWatermarkPreviewSettings;
  customEmojiPacks?: TelegramCustomEmojiPackSummary[];
  categoryIcons?: Record<string, ResolvedEmoji>;
  preferenceIcons?: Record<string, ResolvedEmoji>;
  retryPending: boolean;
  onRegenerateFailure: (run: TestRun, failureIndex: number) => void;
  editsOpen: boolean;
  onToggleEdits: () => void;
  edits: Record<string, string>;
  textFeedback: Record<string, string>;
  imageFeedback: Record<string, string>;
  pending: boolean;
  pendingAction?: { runId: string; index: number; action: string };
  isSaved: (post: Publication) => boolean;
  hasUnsavedText: (run: TestRun, index: number, post: Publication) => boolean;
  onTextChange: (key: string, value: string) => void;
  onTextFeedbackChange: (key: string, value: string) => void;
  onImageFeedbackChange: (key: string, value: string) => void;
  onAction: (input: {
    run: TestRun;
    index: number;
    action: ReviewAction;
    value?: string;
  }) => void;
  onRememberImageRule?: (value: string) => Promise<void>;
}) {
  const tx = useUiText();
  const [imageRuleError, setImageRuleError] = useState("");
  // The new design only shows the post and sends it to the bot.
  const v2 = useAppearance().appearance.design === "v2";
  const publications = run.publications ?? [];
  const slots = telegramAiPostingRunSlots(run);
  const processing = run.status === "RUNNING" || run.status === "SYNCING";
  const [activeIndex, setActiveIndex] = useState(() =>
    processing ? Math.max(0, slots.findIndex(({ publicationIndex }) => publicationIndex !== undefined)) : 0,
  );
  const currentSlot = historyNavigation?.slotIndex ?? Math.min(activeIndex, Math.max(0, slots.length - 1));
  const navigationIndex = historyNavigation?.index ?? currentSlot;
  const navigationCount = historyNavigation?.count ?? slots.length;
  const setNavigationIndex = historyNavigation?.onChange ?? setActiveIndex;
  const slot = slots[currentSlot];
  const index = slot?.publicationIndex ?? 0;
  const post = slot?.publicationIndex === undefined ? undefined : publications[index];
  const failure = slot?.failureIndex === undefined ? undefined : run.failures[slot.failureIndex];
  const key = `${run.id}:${index}`;
  const saved = post ? isSaved(post) : true;
  // The new design has no media retry: a post without ready media goes to the bot as text.
  const textOnly = v2 && Boolean(post && mediaReadiness(post) !== "READY");
  const botDraft = {
    title: post?.title ?? "",
    text: edits[key] ?? post?.text ?? "",
    imageUrls: post?.imageUrl && !textOnly ? [post.imageUrl] : [],
    buttonRows: [],
  };
  const changedText = post ? hasUnsavedText(run, index, post) : false;
  const disabled = processing || pending || saved;
  const watermarkRender = useAiPostingWatermarkRender({
    channelId,
    runId: run.id,
    index,
    active: Boolean(post?.imageUrl && post.imagePreviewUrl && watermarkPreview?.enabled && channelPhotoUrl),
    sourceKey: `${post?.imagePreviewUrl ?? ""}|${channelPhotoUrl ? fingerprintAiPostingSource(channelPhotoUrl) : ""}`,
    settings: watermarkPreview,
  });

  if (!slots.length) return null;
  const navigation = (
    <div className="flex items-center justify-between gap-2">
      <Button variant="secondary" aria-label={tx("Previous post")} disabled={navigationIndex === 0}
        onClick={() => setNavigationIndex(navigationIndex - 1)}>
        <ChevronLeft size={16} />
      </Button>
      <span className="text-sm font-medium text-neutral-300" aria-live="polite">
        {tx("Post {number} of {total}", { number: navigationIndex + 1, total: navigationCount })}
      </span>
      <Button variant="secondary" aria-label={tx("Next post")} disabled={navigationIndex >= navigationCount - 1}
        onClick={() => setNavigationIndex(navigationIndex + 1)}>
        <ChevronRight size={16} />
      </Button>
    </div>
  );

  if (!post) {
    const waiting = run.status === "RUNNING" && !failure;
    const interrupted = failure?.code === "AI_POSTING_GENERATION_INTERRUPTED";
    const emptyText = failure ? isTelegramAiPostingEmptyTextFailure(failure) : false;
    const canRetryText = Boolean(failure?.topic && canRetryTelegramAiPostingText(failure));
    const attemptCost = failure ? failedPublicationCost(run, currentSlot) : undefined;
    return (
      <section aria-label={tx("Preview of the posts")} className="space-y-3">
        {navigation}
        <div className={waiting
          ? "rounded-md border border-neutral-800 p-3 text-sm text-neutral-300"
          : "rounded-md border border-rose-900/70 bg-rose-950/20 p-3 text-sm text-rose-200"}>
          <p className="font-medium">
            {waiting ? tx("The post is still in progress") :
              failure?.topic ? tx("The post “{name}” was not created", { name: failure.topic }) : tx("The post was not created")}
          </p>
          {failure && slot.failureIndex !== undefined && (
            <>
              <p className="mt-1 text-xs">{tx("Stage: {name}", { name: tx(failureStageLabel(failure.code)) })}</p>
              <p className="mt-1">
                {emptyText ? tx("The text is empty.") : failure.reasons?.length ? failure.reasons.join("; ") :
                  (failureMessage[failure.code] ? tx(failureMessage[failure.code]) : tx("Could not prepare the post ({code}).", { code: failure.code }))}
              </p>
              {attemptCost !== undefined && (
                <p className="mt-2 text-xs text-neutral-300">
                  {tx("Cost of the attempts:")} {attemptCost === null ? tx("some costs are not confirmed") : money(attemptCost)}
                </p>
              )}
              <Button variant="primary" className="mt-3" disabled={retryPending || run.status === "RUNNING"}
                onClick={() => onRegenerateFailure(run, slot.failureIndex!)}>
                <RotateCcw size={15} /> {interrupted ? tx("Repeat this post") : canRetryText ? tx("Write the text again") : tx("Generate again (new run)")}
              </Button>
            </>
          )}
        </div>
      </section>
    );
  }

  const mediaReady = mediaReadiness(post) === "READY";
  const mediaMessage = (code: string) => tx((v2 && v2MediaFailureMessage[code]) || failureMessage[code] || "");

  const rememberAndRegenerateMedia = async () => {
    const correction = (imageFeedback[key] ?? "").trim();
    if (!correction || !onRememberImageRule) return;
    setImageRuleError("");
    try {
      await onRememberImageRule(correction);
      onAction({ run, index, action: "regenerate-image", value: correction });
    } catch {
      setImageRuleError(
        tx("Could not save the media rule. Try again."),
      );
    }
  };

  return (
    <section aria-label={tx("Preview of the posts")} className="space-y-3">
      {navigation}

      <div className="grid min-w-0 gap-4 border-t border-neutral-800 pt-4">
        <div className="min-w-0">
          <div className="mx-auto w-full max-w-[346px]">
            <TelegramPostPreview
              channelTitle={channelTitle}
              captionLengthMax={captionLengthMax}
              messageLengthMax={messageLengthMax}
              channelPhotoUrl={channelPhotoUrl}
              customEmojiPacks={customEmojiPacks}
              text={edits[key] ?? post.text}
              longTextMode="CAPTION_THEN_TEXT"
              fitContent={v2}
              imageUrls={post.imageUrl ? [post.imageUrl] : []}
              mediaPreview={post.imageUrl && watermarkPreview ? (
                <AiPostingWatermarkPreview
                  imageUrl={post.imagePreviewUrl || post.imageUrl}
                  storedImageOnly={!post.imagePreviewUrl}
                  avatarUrl={channelPhotoUrl}
                  renderedUrl={watermarkRender.renderedUrl}
                  rendering={watermarkRender.rendering}
                  settings={watermarkPreview}
              />
            ) : undefined}
            onTextChange={
              v2 || processing || saved ? undefined : (value) => onTextChange(key, value)
            }
            />
          </div>
          {!v2 && <p className="mt-2 text-xs text-neutral-400">{tx("Idea: {name}", { name: post.topic })}</p>}
        </div>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 text-xs" aria-label={tx("Editorial structure of the post")}>
            {!v2 && <>
              {post.mediaPreference && (
                <span className="inline-flex items-center gap-1 rounded-full border border-blue-900/70 bg-blue-950/40 px-2 py-1 text-blue-200">
                  <IconAvatar icon={preferenceIcons?.[post.mediaPreference.id] ?? { type: "unicode", value: "🎨" }} size="xs" bordered={false} />
                  {tx("Preference: {name}", { name: post.mediaPreference.name })}
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-full border border-violet-900/70 bg-violet-950/40 px-2 py-1 text-violet-200">
                <IconAvatar icon={categoryIcons?.[post.category] ?? { type: "unicode", value: post.editorialMetadata?.rubric?.emoji || "💡" }} size="xs" bordered={false} />
                {tx("Rubric: {name}", { name: post.editorialMetadata?.rubric?.name ?? post.category })}
              </span>
              {post.editorialMetadata?.length && (
                <span className="rounded-full border border-neutral-700 bg-neutral-800 px-2 py-1 text-neutral-200">
                  {tx("Length: {name}", { name: post.editorialMetadata.length.name })}
                  {post.editorialMetadata.length.minCharacters !== undefined &&
                    ` · ${post.editorialMetadata.length.minCharacters}–${post.editorialMetadata.length.maxCharacters ?? "∞"}`}
                </span>
              )}
            </>}
            <span className="px-2 py-1 text-neutral-400">
              {tx("{count} characters in the post", { count: telegramPreviewPlainText(edits[key] ?? post.text).trim().length })}
            </span>
          </div>
          {!v2 && post.imageUrl && (
            <p className="text-xs text-neutral-400">
              {tx("Media source:")}{" "}
              {post.imageSourceId === "openai-image-generation"
                ? tx("created with AI")
                : post.imageSourceId
                  ? tx("found image")
                  : tx("not known")}
            </p>
          )}
          {mediaReadiness(post) === "READY" && post.mediaFailureCode && (
            <p className="rounded-md border border-amber-900/70 bg-amber-950/20 p-2 text-sm text-amber-200">
              {tx("The new media was not prepared. The previous attachment is kept.")}
            </p>
          )}
          {mediaReadiness(post) !== "READY" && (
            <p
              className={`rounded-md border p-2 text-sm ${mediaReadiness(post) === "FAILED" ? "border-rose-900/70 bg-rose-950/20 text-rose-200" : "border-amber-900/70 bg-amber-950/20 text-amber-200"}`}
            >
              {mediaReadiness(post) === "FAILED"
                ? (post.imageCostUnknown
                    ? tx("The AI provider did not confirm the media result. The text is saved.")
                    : (post.mediaFailureCode && mediaMessage(post.mediaFailureCode)) ||
                      tx("The text is saved. Could not prepare the media."))
                : mediaMessage(post.mediaFailureCode ?? "") || tx(failureMessage.AI_POSTING_IMAGE_SEARCH_EXHAUSTED)}
              {" "}{v2 ? tx("Only the text goes to the bot.") : tx("Approving, saving a draft and sending need an image.")}
            </p>
          )}

          {!v2 && !mediaReady && (
            <Button
              variant="primary"
              disabled={disabled || changedText}
              onClick={() =>
                onAction({ run, index, action: "regenerate-image" })
              }
            >
              {tx("Create media again")}
            </Button>
          )}
          <AiPostingPublicationCosts post={post} />

          <div className="flex flex-wrap gap-2 [&>button]:grow">
            {!v2 && <Button
              variant="primary"
              className="min-h-10 whitespace-normal"
              disabled={disabled || !mediaReady || changedText || post.status === "REJECTED"}
              onClick={() => onAction({ run, index, action: "approve" })}
            >
              <ThumbsUp size={15} /> {" "}{tx("Approve")}
            </Button>}
            <TelegramPostSendToBotButton
              recoveryKey={`ai-posting-preview:${run.id}:${index}`}
              variant="primary"
              className="min-h-10 min-w-fit whitespace-nowrap px-4"
              draft={botDraft}
              prepareDraft={channelId && post.imageUrl && watermarkPreview && !textOnly && !(v2 && !post.imagePreviewUrl) ? async () => {
                if (!post.imagePreviewUrl)
                  throw new Error(tx("This photo has no original without the watermark. Create new media to send it with the new watermark."));
                const { enabled, size, opacity, x, y, glass, look } = watermarkPreview;
                try {
                  const { data } = await api.post<{ imageUrl: string }>(
                    `/telegram-channels/${channelId}/ai-posting/test-runs/${run.id}/bot-image`,
                    { index, enabled, size, opacity, x, y, glass, look },
                  );
                  return { ...botDraft, imageUrls: [data.imageUrl] };
                } catch {
                  throw new Error(tx("Could not prepare the image with the current watermark."));
                }
              } : undefined}
              disabled={processing || pending || (!v2 && !mediaReady)}
            />
            {!v2 && <Button
              type="button"
              variant="secondary"
              className="min-h-10 whitespace-normal"
              disabled={processing}
              aria-expanded={editsOpen}
              onClick={onToggleEdits}
            >
              {tx("Write corrections")}
            </Button>}
          </div>
          {!v2 && <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={disabled || !changedText}
              onClick={() =>
                onAction({
                  run,
                  index,
                  action: "edit",
                  value: edits[key] ?? post.text,
                })
              }
            >
              <Check size={15} /> {" "}{tx("Save text")}
            </Button>
            <Button
              variant="secondary"
              disabled={disabled || !mediaReady || changedText || post.status !== "APPROVED"}
              onClick={() => onAction({ run, index, action: "save" })}
            >
              <Save size={15} /> {" "}{tx("Save draft")}
            </Button>
          </div>}
          {!v2 && editsOpen && !processing && (
            <div className="space-y-3">
              <div className="space-y-2 rounded-lg border border-neutral-800 p-3">
                <AiPostingDictation
                  label={tx("Text correction or reason for rejection")}
                  ariaLabel={tx("Text correction")}
                  value={textFeedback[key] ?? ""}
                  disabled={saved || pending}
                  onChange={(text) => onTextFeedbackChange(key, text)}
                  placeholder={tx("For example: keep the meaning, but write in Ukrainian and add a practical example")}
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={disabled || changedText}
                    onClick={() =>
                      onAction({
                        run,
                        index,
                        action: "regenerate-text",
                        value: textFeedback[key],
                      })
                    }
                  >
                    <WandSparkles size={15} /> {" "}{tx("Generate the text again")}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={
                      disabled ||
                      changedText ||
                      !(textFeedback[key] ?? "").trim()
                    }
                    onClick={() =>
                      onAction({
                        run,
                        index,
                        action: "reject",
                        value: textFeedback[key],
                      })
                    }
                  >
                    <ThumbsDown size={15} /> {" "}{tx("Reject")}
                  </Button>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-neutral-800 p-3">
                <AiPostingDictation
                  label={tx("Media correction and image rules")}
                  ariaLabel={tx("Media correction")}
                  value={imageFeedback[key] ?? ""}
                  disabled={saved || pending}
                  onChange={(text) => onImageFeedbackChange(key, text)}
                  placeholder={tx("For example: more simple editorial illustration, no diagrams or small details")}
                />
                <Button
                  variant="secondary"
                  disabled={
                    disabled ||
                    !onRememberImageRule ||
                    !imageFeedback[key]?.trim()
                  }
                  onClick={rememberAndRegenerateMedia}
                >
                  {pending &&
                  pendingAction?.runId === run.id &&
                  pendingAction.index === index &&
                  pendingAction.action === "regenerate-image" ? (
                    <RotateCw size={15} className="animate-spin" />
                  ) : (
                    <ImagePlus size={15} />
                  )}
                  {tx("Save the rule and update the media")}
                </Button>
                {pending &&
                  pendingAction?.runId === run.id &&
                  pendingAction.index === index &&
                  pendingAction.action === "regenerate-image" && (
                    <p role="status" className="text-sm text-blue-300">
                      {tx("Post 0 of 1 · Media: in progress. The text stays in this post.")}
                    </p>
                  )}
                <Button
                  variant="primary"
                  disabled={disabled || changedText}
                  onClick={() =>
                    onAction({ run, index, action: "regenerate-image" })
                  }
                >
                  {pending &&
                  pendingAction?.runId === run.id &&
                  pendingAction.index === index &&
                  pendingAction.action === "regenerate-image"
                    ? tx("Preparing media…")
                    : mediaReadiness(post) === "READY"
                      ? tx("New media")
                      : tx("Create media again")}
                </Button>
                {imageRuleError && (
                  <p role="alert" className="text-sm text-rose-300">
                    {imageRuleError}
                  </p>
                )}
              </div>
            </div>
          )}
          {post.rejectionReason && (
            <p className="text-xs text-amber-300">
              {tx("Reason: {text}", { text: post.rejectionReason })}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
