import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { AiCategory, AiPostingMode } from '@telegram-system/shared';
import { AI_POSTING_SEARCH_PROMPT_VERSION } from './ai-posting-image-search';
import {
  TELEGRAM_POSTCARD_REVIEW_SCHEMA_ID,
  TELEGRAM_POSTING_DRAFT_SCHEMA_ID,
  TELEGRAM_POSTING_REVIEW_SCHEMA_ID,
} from './ai-model-registry';

export type AiExecutionRequest = {
  userId: string;
  workspaceId: string;
  category: AiCategory;
  operationId: string;
  mode: 'MANUAL' | 'AUTOMATIC';
  input: string;
  /** Server-only, transient image; never persisted in operation records. */
  image?: { mime: 'image/jpeg'; data: Buffer };
  revisionDraft?: boolean;
  postingDraft?: boolean;
  postingReview?: boolean;
  /** Server-only text whose paid editorial check must not repeat within 24 hours. */
  postingReviewText?: string;
  /** Text classification or judgement: runs on the cheap model. */
  simple?: boolean;
  postcardReview?: boolean;
  /** Anatomy and artifact inspection of one picture, on a stronger vision model. */
  imageDefectReview?: boolean;
  postingImageSearch?: { domain?: string };
  postingImageSize?: '1024x1024' | '1024x1536' | '1536x1024';
  /** Restricts this experimental manual media batch to one approved source. */
  mediaPilotSourceId?: string;
  /** Trusted server instructions; never populated from a client override. */
  instructions?: string;
  businessObjectId?: string;
  aiPosting?: {
    channelId: string;
    testRunId?: string;
    autopilotRunId?: string;
    publicationIndex?: number;
    attempt?: number;
    postingMode: AiPostingMode;
    /** The channel daily limit applies to paid AI Posting operations. */
    dailyBudget?: string | null;
    monthlyBudget?: string | null;
  };
  /** Opt-in bounded result persistence for explicitly supported business categories. */
  durableVersion?: string;
  signal?: AbortSignal;
  /** Called every minute while the request waits for the subscription; a rejection ends the wait. */
  heartbeat?: () => Promise<unknown>;
  /** Server-only authorization performed within the admission transaction. */
  admissionGuard?: (tx: Prisma.TransactionClient) => Promise<void>;
};
export const operationFingerprint = (request: AiExecutionRequest) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        request.category,
        request.mode,
        request.input,
        // Former chatPlan slot: kept as a constant so fingerprints of pre-removal operations stay replayable.
        false,
        request.revisionDraft === true,
        ...(request.postingDraft ? [TELEGRAM_POSTING_DRAFT_SCHEMA_ID] : []),
        ...(request.postcardReview ? [TELEGRAM_POSTCARD_REVIEW_SCHEMA_ID] : []),
        ...(request.imageDefectReview ? ['image-defect-review'] : []),
        ...(request.postingImageSize ? [request.postingImageSize] : []),
        ...(request.postingReview ? [TELEGRAM_POSTING_REVIEW_SCHEMA_ID] : []),
        ...(request.postingReviewText !== undefined ? [createHash('sha256').update(request.postingReviewText).digest('hex')] : []),
        ...(request.postingImageSearch ? [AI_POSTING_SEARCH_PROMPT_VERSION, request.postingImageSearch.domain ?? null] : []),
        request.businessObjectId ?? null,
        request.aiPosting
          ? {
              channelId: request.aiPosting.channelId,
              testRunId: request.aiPosting.testRunId ?? null,
              autopilotRunId: request.aiPosting.autopilotRunId ?? null,
              publicationIndex: request.aiPosting.publicationIndex ?? null,
              attempt: request.aiPosting.attempt ?? null,
              postingMode: request.aiPosting.postingMode,
            }
          : null,
        ...(request.image
          ? [
              request.image.mime,
              createHash('sha256').update(request.image.data).digest('hex'),
            ]
          : []),
        ...(request.mediaPilotSourceId ? [request.mediaPilotSourceId] : []),
        ...(request.instructions !== undefined ? [request.instructions] : []),
        ...(request.durableVersion !== undefined
          ? [request.durableVersion]
          : []),
      ]),
    )
    .digest('hex');

