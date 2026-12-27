import type { BulkActionResultItem } from "./post-groups";

export type OperationStatus = "success" | "partial" | "failed" | "skipped";

export type TelegramChannelAccessMode =
  | "PUBLIC"
  | "PRIVATE"
  | "PRIVATE_INVITE"
  | "PRIVATE_JOIN_REQUEST"
  | "UNKNOWN";

export type SyncStepResult = {
  step: string;
  status: OperationStatus;
  errorCode: string | null;
  message: string;
  durationMs: number;
  metadata: Record<string, unknown>;
};

export type SyncOperationResult = {
  status: Exclude<OperationStatus, "skipped">;
  source: string;
  steps: SyncStepResult[];
};

export type StructuredApiError = {
  code: string;
  /** English compatibility fallback. Consumers should resolve `code` first. */
  message?: string;
  params?: import("../i18n/contracts").TranslationParams;
  details?: Record<string, unknown> | string | null;
  correlationId?: string;
};

export type BulkProgressEvent<TItem = BulkActionResultItem> = {
  type: "progress";
  item: TItem;
  current: number;
  total: number;
};

export type StreamCompleteEvent<TResult> = {
  type: "complete";
  result: TResult;
};

export type StreamErrorEvent = {
  type: "error";
  code: string;
  params?: import("../i18n/contracts").TranslationParams;
  /** English compatibility fallback. Consumers should resolve `code` first. */
  message?: string;
  correlationId?: string;
  /** HTTP status of the underlying error, when the streaming server provides it. */
  status?: number;
};

export type TelegramChannelSyncProgressPhase =
  | "sync_step"
  | "discovering_invite_admins"
  | "loading_invite_links"
  | "saving_invite_links"
  | "completed";

export type TelegramChannelSyncProgressItem = {
  phase: TelegramChannelSyncProgressPhase;
  message: string;
  stageCurrent?: number;
  stageTotal?: number;
  warnings?: string[];
};

export type StreamEvent<TResult, TItem = BulkActionResultItem> =
  | BulkProgressEvent<TItem>
  | { type: "heartbeat"; at: string }
  | StreamCompleteEvent<TResult>
  | StreamErrorEvent;
