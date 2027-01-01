import type { TelegramAiPostingImageSearch, TelegramAiPostingOperationContext, TelegramAiPostingRunProgress, TelegramAiPostingRunProgressRead } from "@telegram-system/shared";
import type { UiText } from "@/i18n/ui-text";
import type { AiPostingFeedbackSuggestion } from "./ai-posting-feedback-suggestion";

export type Publication = {
  publicationIndex?: number;
  topic: string;
  title: string;
  text: string;
  imageUrl: string | null;
  imagePreviewUrl?: string | null;
  mediaPreference?: { id: string; name: string } | null;
  imageSourceId: string | null;
  savedPostId: string | null;
  status: string;
  rejectionReason: string | null;
  format: string;
  category: string;
  editorialMetadata?: {
    sphere?: { id: string; name: string; emoji: string; tier?: string } | null;
    rubric?: { id: string; name: string; emoji: string } | null;
    length?: { id: string; name: string; emoji: string; minCharacters?: number; maxCharacters?: number | null } | null;
  };
  mediaReadiness?: "READY" | "MISSING" | "FAILED";
  mediaFailureCode?: string;
  imageCostUnknown?: boolean;
  mediaSearch?: TelegramAiPostingImageSearch;
  imageSearchQuery?: string;
  imagePrompt?: string;
  mediaMode?: "found" | "ai" | "hybrid";
  costs: Record<string, string | null>;
  operations: Array<TelegramAiPostingOperationContext & {
    stage: string;
    attempt?: number;
    category?: string;
    inputTokens?: number | null;
    outputTokens?: number | null;
    model: string;
    actualCost: string | null;
    pricingStatus?: string;
    status: string;
  }>;
  ideaSources: Array<{ id: string; type: string; value: string }>;
};

export type SourceDiagnostic = {
  sourceId: string;
  sourceType: string;
  displayValue: string;
  status: "COLLECTED" | "UNAVAILABLE" | "INELIGIBLE" | "EMPTY" | "SKIPPED";
  reason?: string;
};

export type TestRun = TelegramAiPostingRunProgressRead & {
  id: string;
  version: number;
  settingsVersion: number;
  requestedCount?: number;
  createdAt: string;
  publications: Publication[];
  generated?: Publication[];
  sourceDiagnostics?: SourceDiagnostic[];
  failures: Array<{ publicationIndex?: number; topic?: string; code: string; reasons?: string[]; retryText?: boolean }>;
  feedback: Array<
    AiPostingFeedbackSuggestion & { feedback: string; status: string }
  >;
  planningCost?: string;
  textCost?: string;
  imageCost?: string;
  reviewCost?: string;
  operations?: Array<{
    provider?: string;
    stage: string;
    status: string;
    publicationIndex?: number;
    actualCost?: string | null;
    pricingStatus?: string;
  }>;
};

/** English sentences are the dictionary keys: the screen shows them through `useUiText`. */
export const generationStageLabel: Record<string, string> = {
  sources: "Collecting material for the posts",
  planning: "Choosing topics",
  text: "Writing the text",
  review: "Reviewing the text",
  image: "Choosing media",
  publication: "The post is ready",
  "slot-failed": "Could not prepare the post",
};

export function publicationBatchProgress(progress: TelegramAiPostingRunProgress) {
  const total = Math.max(1, progress.count);
  // Earlier snapshots saved the current slot and ready count, but not settled slots.
  const current = Math.min(total, progress.processed ?? Math.max(progress.complete, progress.publicationIndex));
  return { current, total, percent: Math.round((current / total) * 100) };
}

export function failureStageLabel(code: string) {
  if (code === "AI_POSTING_PLAN_INVALID" || /^AI_POSTING_PLANNING_/.test(code)) return "topic plan";
  if (["AI_POSTING_DRAFT_INVALID", "AI_POSTING_CAPTION_INVALID"].includes(code) || /^AI_POSTING_TEXT_/.test(code)) return "text generation";
  if (/^AI_POSTING_REVIEW_/.test(code)) return "text review";
  if (/^AI_POSTING_IMAGE_/.test(code)) return "media preparation";
  if (code === "AI_POSTING_TOPIC_REPETITION") return "choice of topics";
  return "post preparation";
}

export const failureMessage: Record<string, string> = {
  AI_CAPACITY_EXHAUSTED: "AI cannot take the request at this stage right now. Try to generate again later.",
  AI_BUDGET_RATE_LIMITED: "Too many AI requests in a minute. Wait a minute and try again.",
  AI_POSTING_PLAN_INVALID: "AI returned an incomplete or wrong topic plan twice. Try to generate again.",
  AI_POSTING_GENERATION_INTERRUPTED: "The preparation of this post was interrupted. The ready posts are saved.",
  AI_POSTING_TEXT_EMPTY: "The text is empty.",
  AI_POSTING_IMAGE_SEARCH_SHARE_LIMIT: "No photo fits. The text is saved: this run has used up its AI images.",
  AI_POSTING_IMAGE_SEARCH_EXHAUSTED: "The text is saved. The automatic search found no fitting photo.",
  AI_POSTING_DRAFT_INVALID:
    "The model did not answer in the post format. The text was not saved.",
  AI_POSTING_TOPIC_REPETITION:
    "Could not find enough different topics. Check the history and description of the channel, then try a smaller batch.",
  AI_POSTING_TEXT_OUTPUT_INVALID:
    "The model returned no readable text. Try to generate again.",
  AI_POSTING_TEXT_PROVIDER_ERROR:
    "The AI provider could not prepare the text. Check the settings and that the chosen model is available.",
  AI_POSTING_REVIEW_ALREADY_CHECKED: "This text was already reviewed in the last 24 hours. Change the text or try again later.",
  AI_POSTING_CHANNEL_DAILY_BUDGET_EXHAUSTED: "The channel daily AI budget is exhausted. Try again after midnight UTC.",
  AI_POSTING_REVIEW_REJECTED:
    "The text did not pass the editorial review after several attempts.",
  AI_POSTING_TELEGRAM_LENGTH: "The text does not fit in a Telegram media caption.",
  AI_POSTING_DUPLICATE_CONTENT:
    "The text is too close to a published or scheduled one.",
  AI_REQUEST_BUDGET_EXCEEDED:
    "The media was not created: the highest possible cost of the request is above the AI limit. Check the cost limit per request in the AI settings.",
  AI_POSTING_IMAGE_REFERENCE_UNAVAILABLE:
    "Could not load the references of the chosen preference. Check them and create the media again.",
  AI_POSTING_IMAGE_AVATAR_UNAVAILABLE:
    "Could not load the channel picture for the image. Check the channel picture and create the media again.",
  AI_POSTING_IMAGE_PROVIDER_FAILED: "The AI provider could not create the media.",
  AI_POSTING_IMAGE_STORAGE_UPLOAD_FAILED_TOO_BUSY: "The storage was overloaded. The text is ready, the image was not saved.",
  AI_POSTING_IMAGE_DUPLICATE: "The channel has already used this image. Create new media.",
  AI_POSTING_IMAGE_STORAGE_FAILED: "Could not save the media to the library.",
  AI_POSTING_IMAGE_STORAGE_CONFIG_MISSING:
    "The media storage is not set up. Check the B2 settings in the API environment.",
  AI_POSTING_IMAGE_STORAGE_AUTH_FAILED:
    "The media storage refused the API sign-in. Check the B2 key and its permissions.",
  AI_POSTING_IMAGE_STORAGE_BUCKET_FAILED:
    "The API could not find the configured media storage folder. Check the bucket name in B2.",
  AI_POSTING_IMAGE_STORAGE_CHECK_FAILED:
    "Could not check whether the file is in the media storage.",
  AI_POSTING_IMAGE_STORAGE_UPLOAD_PREPARE_FAILED:
    "The storage gave no address for the media upload.",
  AI_POSTING_IMAGE_STORAGE_UPLOAD_FAILED:
    "Could not upload the image to the B2 storage. Create the media again.",
  AI_POSTING_IMAGE_STORAGE_CONTENT_TYPE_UNSUPPORTED:
    "The library does not support this image format.",
  AI_POSTING_NO_DRAFTS_CREATED:
    "AI could not prepare any post. Open the run below to see the reasons and the review notes.",
  AI_POSTING_GENERATION_FAILED:
    "The generation did not finish. The reason was not saved. Try to generate the post again.",
};

export function resolveTestConsoleError(error: unknown) {
  const responseErrorMessage = (
    error as {
      response?: { status?: number; data?: { message?: unknown } };
    } | null
  )?.response?.data?.message;
  const message =
    typeof responseErrorMessage === "string"
      ? responseErrorMessage
      : error instanceof Error
        ? error.message
        : responseErrorMessage;
  const status = (error as { response?: { status?: number } } | null)?.response
    ?.status;
  const code =
    typeof message === "string"
      ? message
      : message && typeof message === "object" && "code" in message
        ? String((message as { code: unknown }).code)
        : "";
  return { code, status, message };
}

export function mediaReadiness(post: Publication) {
  if (!post.imageUrl)
    return post.mediaReadiness === "FAILED" ? "FAILED" : "MISSING";
  return post.mediaReadiness ?? "READY";
}

export const aiPostingTestRunKeys = (id: string) => {
  const root = ["telegram-ai-posting", id] as const;
  return { root, runs: [...root, "test-runs"] as const, progress: (runId: string) => [...root, "run-progress", runId] as const };
};

export function money(value: string | null | undefined) {
  return value === null || value === undefined
    ? "UNKNOWN/UNPRICED"
    : `$${value}`;
}

export function addMoney(
  left: string | null | undefined,
  right: string | null | undefined,
) {
  if (
    left === null ||
    left === undefined ||
    right === null ||
    right === undefined
  )
    return null;
  return addDecimalStrings([left, right]);
}

/** Subscription work is priced for comparison but not charged, so a sum must say when it holds some. */
export function subscriptionNote(operations: Array<{ actualCost?: string | null; provider?: string }>, tx: UiText) {
  const priced = operations.filter(({ actualCost }) => Number(actualCost) > 0);
  const covered = priced.filter(({ provider }) => provider === "chatgpt").length;
  if (!covered) return "";
  return ` · ${covered === priced.length ? tx("subscription, not charged") : tx("partly on subscription, not charged")}`;
}

export function totalCost(costs: Record<string, string | null>) {
  const values = ["planning", "text", "image", "review"].map(
    (stage) => costs[stage],
  );
  if (values.some((value) => value === null || value === undefined))
    return null;
  return addDecimalStrings(values as string[]);
}

export function failedPublicationCost(run: TestRun, index: number) {
  const operations = run.operations?.filter((operation) => operation.publicationIndex === index);
  if (!operations?.length) return undefined;
  return operations.some((operation) => operation.actualCost == null && operation.pricingStatus !== "NOT_SENT")
    ? null
    : addDecimalStrings(operations.map((operation) => operation.actualCost ?? "0"));
}

function addDecimalStrings(values: string[]) {
  const scale = 12;
  const factor = BigInt(10) ** BigInt(scale);
  const total = values.reduce((sum, value) => {
    const [whole, fraction = ""] = value.split(".");
    return (
      sum +
      BigInt(whole) * factor +
      BigInt(fraction.padEnd(scale, "0").slice(0, scale))
    );
  }, BigInt(0));
  const whole = total / factor;
  const fraction = String(total % factor)
    .padStart(scale, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}
