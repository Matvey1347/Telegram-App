import type { StructuredApiError } from "./operations";
import type { ResolvedEmoji } from "./resolved-emoji";

/** Contract of durable server jobs. See docs/architecture/SERVER_JOBS.md. */
export type WorkspaceJobKind =
  | "cross_promotion.schedule"
  | "cross_promotion.reschedule"
  | "cross_promotion.reschedule_publish_now"
  | "cross_promotion.update_publication"
  | "cross_promotion.remove"
  | "ad_sale.checkout"
  | "ad_sale.edit"
  | "ad_sale.cancel_publications"
  | "cross_promotion.publish_now"
  | "cross_promotion.publish_publication_now"
  | "cross_promotion.publication_update"
  | "posts.schedule_batch"
  | "posts.reschedule_channel"
  | "posts.unified_import"
  | "posts.import_posts"
  | "posts.import_groups"
  | "posts.publish_group"
  | "posts.reset_group"
  | "posts.delete_batch"
  | "channels.import_account"
  | "channels.sync"
  | "channels.sync_all"
  | "crm.follow_up_mailing"
  | "leads.refresh_sources";

export type WorkspaceJobStatus =
  | "QUEUED"
  | "RUNNING"
  | "SUCCEEDED"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLED";

export const WORKSPACE_JOB_ACTIVE_STATUSES = [
  "QUEUED",
  "RUNNING",
] as const satisfies readonly WorkspaceJobStatus[];

/** Closed set of stage codes; the client localizes each one. */
export type WorkspaceJobPhase =
  | "VALIDATING"
  | "DELETING"
  | "CREATING_POSTS"
  | "SCHEDULING"
  | "PUBLISHING"
  | "SAVING"
  | "SYNCING"
  | "SENDING";

export type WorkspaceJobSubjectType =
  | "CROSS_PROMOTION_PLAN"
  | "TELEGRAM_AD_SALE"
  | "TELEGRAM_CHANNEL"
  /** Reading a channel. Not the channel itself, whose posts may be planned meanwhile. */
  | "CHANNEL_SYNC"
  | "TELEGRAM_USER_ACCOUNT"
  /** All channels of the workspace; the id is the workspace itself. */
  | "WORKSPACE_CHANNELS"
  /** Messages to all clients who did not reply; the id is the workspace. */
  | "CRM_FOLLOW_UP"
  /** A lead source, or all of them when the id is the workspace. */
  | "LEAD_SOURCES";

export type WorkspaceJobSubject = {
  type: WorkspaceJobSubjectType;
  id: string;
  /** Display name captured at admission, so a toast needs no extra read. */
  title: string;
};

export type WorkspaceJobProgress = {
  phase: WorkspaceJobPhase;
  /** Never decreases within one job. */
  completed: number;
  /** Fixed at admission. */
  total: number;
  failed: number;
};

export type WorkspaceJobStepFailure = {
  /** Stable step key, for example `${publicationId}:${channelId}`. */
  stepKey: string;
  /** Name of what the step is about when that is not a channel. */
  title?: string;
  channel: {
    id: string;
    title: string;
    avatarPresentation: ResolvedEmoji | null;
  } | null;
  error: StructuredApiError;
  retryable: boolean;
};

/** Compact form embedded as `activeJob` in subject read models. */
export type WorkspaceJobSummary = {
  id: string;
  kind: WorkspaceJobKind;
  status: WorkspaceJobStatus;
  progress: WorkspaceJobProgress;
};

export type WorkspaceJob = WorkspaceJobSummary & {
  subject: WorkspaceJobSubject | null;
  failures: WorkspaceJobStepFailure[];
  failuresTruncated: boolean;
  /** Reason of a FAILED job. */
  error: StructuredApiError | null;
  cancelRequested: boolean;
  canCancel: boolean;
  canRetry: boolean;
  /** Null for a finished job: the client stops polling. */
  nextPollInMs: number | null;
  createdAt: string;
  /** Moves with every write to the job: of two answers the later one wins. */
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  acknowledgedAt: string | null;
};

export type WorkspaceJobAdmission = { job: WorkspaceJob; replayed: boolean };
export type WorkspaceJobList = { items: WorkspaceJob[] };
