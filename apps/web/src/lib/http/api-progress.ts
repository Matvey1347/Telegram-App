import type {
  BulkActionResult,
  BulkActionResultItem,
  StreamEvent,
  StreamErrorEvent,
} from "@telegram-system/shared";
import { apiBaseUrl, beginApiRequest } from "./api-client";
import { fetchApiStream } from "./production-confirmation";
import { currentUiCopy } from "@/lib/ui-i18n";

export type BulkProgressHandler = (
  item: BulkActionResultItem,
  current: number,
  total: number,
) => void;

export type StreamProgressHandler<TItem = BulkActionResultItem> = (
  item: TItem,
  current: number,
  total: number,
) => void;
export type StreamRequestOptions = {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  method?: "POST" | "PATCH";
  onHeartbeat?: () => void;
};

/**
 * Error for a streamed action that failed before the stream started (non-2xx
 * response). Carries the server's user message plus `code`, `details` and
 * `correlationId` so feedback surfaces can show them instead of raw JSON.
 */
export class ApiStreamError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: string;
  readonly correlationId?: string;
  readonly afterProgress: boolean;
  readonly answered: boolean;
  readonly params?: StreamErrorEvent["params"];

  constructor(
    message: string,
    init: {
      status: number;
      code?: string;
      details?: string;
      correlationId?: string;
      afterProgress?: boolean;
      answered?: boolean;
      params?: StreamErrorEvent["params"];
    },
  ) {
    super(message);
    this.name = "ApiStreamError";
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.correlationId = init.correlationId;
    this.afterProgress = init.afterProgress ?? false;
    this.answered = init.answered ?? false;
    this.params = init.params;
  }
}

/** The server answered with a refusal; false when its answer was lost on the way. */
export function isAnsweredRefusal(error: unknown) {
  if (error instanceof ApiStreamError) return error.status < 500 || error.answered;
  return error instanceof Error && (error as { answered?: boolean }).answered === true;
}

function optionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

async function streamHttpError(response: Response): Promise<ApiStreamError> {
  const body = await response.text();
  const fallback = `${currentUiCopy().requestFailedWithStatus} ${response.status}`;
  let parsed: Record<string, unknown> | null = null;
  try {
    const value: unknown = JSON.parse(body);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      parsed = value as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }
  if (!parsed) {
    return new ApiStreamError(body.trim() || fallback, {
      status: response.status,
    });
  }
  const rawMessage = parsed.message;
  const message = Array.isArray(rawMessage)
    ? rawMessage.join("\n")
    : optionalString(rawMessage);
  return new ApiStreamError(message || fallback, {
    status: response.status,
    code: optionalString(parsed.code),
    details: optionalString(parsed.details),
    correlationId: optionalString(parsed.correlationId),
  });
}

async function streamAction<TResult, TItem = BulkActionResultItem>(
  path: string,
  payload: unknown,
  onProgress: StreamProgressHandler<TItem>,
  options?: StreamRequestOptions,
): Promise<TResult> {
  const correlationId = beginApiRequest();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/x-ndjson",
    "X-Correlation-Id": correlationId,
  };
  if (typeof window !== "undefined") {
    const workspaceId = localStorage.getItem("selected-workspace-id");
    if (workspaceId) headers["X-Workspace-Id"] = workspaceId;
  }
  Object.assign(headers, options?.headers);
  const response = await fetchApiStream(
    `${apiBaseUrl}${path}`,
    {
      method: options?.method ?? "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload ?? {}),
      signal: options?.signal,
    },
    payload,
  );
  if (!response.ok || !response.body) {
    throw await streamHttpError(response);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed: TResult | null = null;
  let progressed = false;
  const consumeLine = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as StreamEvent<TResult, TItem>;
    if (event.type === "progress") {
      progressed = true;
      onProgress(event.item, event.current, event.total);
    } else if (event.type === "heartbeat") {
      options?.onHeartbeat?.();
    } else if (event.type === "complete") {
      completed = event.result;
    } else {
      if (typeof event.status === "number") {
        throw new ApiStreamError(event.message || currentUiCopy().operationFailed, { status: event.status, code: event.code, params: event.params, correlationId: event.correlationId, afterProgress: progressed, answered: true });
      }
      const error = new Error(event.message) as Error & {
        correlationId?: string;
        answered?: boolean;
        code?: string;
        params?: typeof event.params;
      };
      error.correlationId = event.correlationId;
      error.answered = true;
      error.code = event.code;
      error.params = event.params;
      throw error;
    }
  };
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    lines.forEach(consumeLine);
    if (done) break;
  }
  consumeLine(buffer);
  if (!completed) throw new Error("The bulk action stream ended unexpectedly");
  return completed as TResult;
}

export async function streamBulkAction(
  path: string,
  payload: unknown,
  onProgress: BulkProgressHandler,
) {
  return streamAction<BulkActionResult, BulkActionResultItem>(
    path,
    payload,
    onProgress,
  );
}

export async function streamProgressAction<
  TResult,
  TItem = { message?: string },
>(
  path: string,
  payload: unknown,
  onProgress: StreamProgressHandler<TItem>,
  options?: StreamRequestOptions,
): Promise<TResult> {
  return streamAction<TResult, TItem>(path, payload, onProgress, options);
}
