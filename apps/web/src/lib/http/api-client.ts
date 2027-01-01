import axios, { AxiosHeaders, type AxiosError, type AxiosRequestConfig, type InternalAxiosRequestConfig } from "axios";
import type { StructuredApiError } from "@telegram-system/shared";
import { publicWebEnvironment } from "@/config/public-env";
import {
  markSession,
  sessionHint,
  isAuthPath,
  leaveForLogin,
  getAuthRedirectPath,
  rememberAuthReturnTo,
} from "../features/identity/auth";
import { clearPersistedQueryCache } from "@/providers/query-provider";
import { setDraftUser } from "@/lib/workspace-modal-drafts";
import { resolveBrowserApiBase } from "./api-base";
import { productionActionHeaders } from "./production-confirmation";
import { createHttpTransport, createRequestCorrelationId } from "./transport";
import { currentUiCopy } from "@/lib/ui-i18n";

export const apiBaseUrl = resolveBrowserApiBase(publicWebEnvironment.apiUrl);
export const api = createHttpTransport({ baseURL: apiBaseUrl });
let lastCorrelationId: string | null = null;
let freshReadRequestsInFlight = 0;
let quietFeedbackScopes = 0;
export function getLastCorrelationId() {
  return lastCorrelationId;
}
export async function withFreshApiReads<T>(run: () => Promise<T>): Promise<T> {
  freshReadRequestsInFlight += 1;
  try {
    return await run();
  } finally {
    freshReadRequestsInFlight = Math.max(0, freshReadRequestsInFlight - 1);
  }
}
/**
 * Runs a multi-request action (a modal save, a checkout workflow) without the
 * per-request automatic *success* alerts; the caller shows one result alert
 * itself. Failures are still announced so a request that starts in the same
 * window for an unrelated reason can never fail silently (the caller's own
 * error alert replaces the matching API one within the dedupe window).
 */
export async function withQuietApiFeedback<T>(run: () => Promise<T>): Promise<T> {
  quietFeedbackScopes += 1;
  try {
    return await run();
  } finally {
    quietFeedbackScopes = Math.max(0, quietFeedbackScopes - 1);
  }
}
export const API_MUTATION_EVENT = "telegram-system:api-mutation";
export type ApiFeedbackMode = "automatic" | "managed" | "silent";

export type ApiFeedbackConfig = {
  mode?: ApiFeedbackMode;
  operationId?: string;
  title?: string;
  loadingMessage?: string;
  successMessage?: string;
  errorMessage?: string;
  icon?: {
    emoji?: string | null;
    imageUrl?: string | null;
  };
};

export type StructuredApiErrorPayload = Partial<StructuredApiError> & {
  message?: string;
  code?: string;
  statusCode?: number;
  correlationId?: string;
};

export type ApiMutationEventDetail = {
  method?: string;
  id: string;
  phase: "start" | "success" | "error";
  title?: string;
  message?: string;
  details?: string;
  code?: string;
  correlationId?: string;
  icon?: {
    emoji?: string | null;
    imageUrl?: string | null;
  };
  mode?: ApiFeedbackMode;
};

function emitMutationEvent(detail: ApiMutationEventDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ApiMutationEventDetail>(API_MUTATION_EVENT, { detail }),
  );
}

function isMutationMethod(method?: string) {
  return ["post", "put", "patch", "delete"].includes(
    String(method || "").toLowerCase(),
  );
}

function extractStructuredApiError(
  error: unknown,
): StructuredApiErrorPayload | null {
  if (!axios.isAxiosError(error) || !error.response?.data) {
    return null;
  }
  const payload = error.response.data as Partial<StructuredApiErrorPayload> & {
    message?: string | string[];
  };
  const message = Array.isArray(payload.message)
    ? payload.message.join("\n")
    : typeof payload.message === "string"
      ? payload.message
      : undefined;
  return {
    message: message || currentUiCopy().requestFailed,
    details: payload.details ?? undefined,
    ...(typeof payload.code === "string" ? { code: payload.code } : {}),
    statusCode:
      typeof payload.statusCode === "number"
        ? payload.statusCode
        : error.response.status,
    ...(typeof payload.correlationId === "string"
      ? { correlationId: payload.correlationId }
      : {}),
  };
}

function defaultErrorMessage(error: unknown) {
  if (!axios.isAxiosError(error)) {
    return currentUiCopy().genericError;
  }
  if (!error.response) {
    return currentUiCopy().networkError;
  }
  const raw = error.response.data?.message;
  const message = Array.isArray(raw)
    ? raw.join("\n")
    : String(raw || "").trim();
  if (
    !message ||
    /internal server error/i.test(message) ||
    /^error$/i.test(message)
  ) {
    return currentUiCopy().serverError;
  }
  return message;
}

function aiLimitMessage(raw: string) {
  if (raw === "AI_BUDGET_RATE_LIMITED") return currentUiCopy().aiRateLimited;
  if (raw === "AI_POSTING_CHANNEL_DAILY_BUDGET_EXHAUSTED") return currentUiCopy().aiChannelDailyBudgetExhausted;
  if (raw === "AI_POSTING_REVIEW_ALREADY_CHECKED") return currentUiCopy().aiReviewAlreadyChecked;
  if (raw === "AI_BUDGET_EXHAUSTED") return currentUiCopy().aiBudgetExhausted;
  return raw;
}

function errorFeedback(error: unknown, fallback?: string) {
  const structured = extractStructuredApiError(error);
  const raw = structured?.message?.trim();
  const message =
    (raw && aiLimitMessage(raw)) || fallback || defaultErrorMessage(error);
  const details =
    typeof structured?.details === "string" ? structured.details : undefined;
  const code =
    typeof structured?.code === "string" ? structured.code : undefined;
  const correlationId =
    typeof structured?.correlationId === "string"
      ? structured.correlationId
      : undefined;
  return { message, details, code, correlationId };
}
/** The text of a failed request for a form that shows the error itself. */
export function apiErrorMessage(error: unknown) {
  return errorFeedback(error).message;
}
type FeedbackAwareConfig = AxiosRequestConfig & {
  feedback?: ApiFeedbackConfig;
};
export function withFeedback(config: FeedbackAwareConfig): FeedbackAwareConfig {
  return config;
}
export const silentFeedbackConfig = withFeedback({
  feedback: { mode: "silent" },
});

export function beginApiRequest() {
  const correlationId = createRequestCorrelationId();
  lastCorrelationId = correlationId;
  return correlationId;
}

export function isApiNetworkError(error: unknown) {
  return (
    axios.isAxiosError(error) &&
    !error.response &&
    (error.code === "ERR_NETWORK" ||
      error.code === "ERR_FAILED" ||
      error.code == null)
  );
}

api.interceptors.request.use(async (config) => {
  const correlationId = beginApiRequest();
  config.headers["X-Correlation-Id"] = correlationId;
  if (typeof window !== "undefined") {
    const workspaceId = localStorage.getItem("selected-workspace-id");
    if (workspaceId && !config.headers.has("X-Workspace-Id")) {
      config.headers["X-Workspace-Id"] = workspaceId;
      (config as typeof config & { selectedWorkspace?: boolean }).selectedWorkspace = true;
    }
  }
  if (
    String(config.method || "get").toLowerCase() === "get" &&
    freshReadRequestsInFlight > 0
  ) {
    config.headers["X-Bypass-Response-Cache"] = "1";
    config.headers["Cache-Control"] = "no-cache";
    config.headers.Pragma = "no-cache";
  }
  if (isMutationMethod(config.method)) {
    const liveHeaders = new Headers();
    for (const name of ["Authorization", "X-Workspace-Id"]) {
      const value = config.headers.get(name);
      if (value) liveHeaders.set(name, String(value));
    }
    await productionActionHeaders(
      config.method!.toUpperCase(),
      api.getUri(config),
      liveHeaders,
      config.data,
      config.signal as AbortSignal | undefined,
    );
    for (const name of ["x-live-action-confirmation", "x-operator-revision"]) {
      const value = liveHeaders.get(name);
      if (value) config.headers.set(name, value);
    }
    const feedback = (config as FeedbackAwareConfig).feedback;
    const mode = feedback?.mode || "automatic";
    if (mode === "managed" || mode === "silent") {
      return config;
    }
    const requestId =
      feedback?.operationId ||
      `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    (
      config as typeof config & {
        mutationRequestId?: string;
        mutationFeedback?: ApiFeedbackConfig;
      }
    ).mutationRequestId = requestId;
    (
      config as typeof config & {
        mutationFeedback?: ApiFeedbackConfig;
        quietSuccessFeedback?: boolean;
      }
    ).mutationFeedback = feedback;
    (config as typeof config & { quietSuccessFeedback?: boolean }).quietSuccessFeedback =
      quietFeedbackScopes > 0;
    emitMutationEvent({
      id: requestId,
      phase: "start",
      title: feedback?.title,
      message: feedback?.loadingMessage || currentUiCopy().waitingForServer,
      icon: feedback?.icon,
      mode,
    });
  }
  return config;
});

api.interceptors.response.use(
  (response) => {
    const path = response.config.url;
    // A session check started before logout must not re-enable persisted writes.
    if (path === "/auth/login" || path === "/auth/register" || (path === "/auth/me" && sessionHint() !== "signed-out")) {
      // Before markSession: its listeners may render a window that reads drafts.
      setDraftUser(response.data?.user?.id);
      markSession("active");
    }
    const requestId = (
      response.config as typeof response.config & {
        mutationRequestId?: string;
      }
    ).mutationRequestId;
    const feedback = (
      response.config as typeof response.config & {
        mutationFeedback?: ApiFeedbackConfig;
      }
    ).mutationFeedback;
    const quietSuccess = (
      response.config as typeof response.config & {
        quietSuccessFeedback?: boolean;
      }
    ).quietSuccessFeedback;
    if (requestId && !quietSuccess) {
      emitMutationEvent({
        id: requestId,
        phase: "success",
        title: feedback?.title,
        // No default English text here: the toast picks the interface-language
        // notice from the HTTP method when no explicit message was given.
        message: feedback?.successMessage,
        method: response.config.method,
        icon: feedback?.icon,
        mode: feedback?.mode || "automatic",
      });
    }
    return response;
  },
  (error) => {
    const requestId = (
      error?.config as { mutationRequestId?: string } | undefined
    )?.mutationRequestId;
    const feedback = (
      error?.config as { mutationFeedback?: ApiFeedbackConfig } | undefined
    )?.mutationFeedback;
    if (requestId) {
      const normalizedError = errorFeedback(error, feedback?.errorMessage);
      emitMutationEvent({
        id: requestId,
        phase: "error",
        title: feedback?.title,
        message: normalizedError.message,
        details: normalizedError.details,
        code: normalizedError.code,
        correlationId: normalizedError.correlationId,
        icon: feedback?.icon,
        mode: feedback?.mode || "automatic",
      });
    }
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 401 &&
      typeof window !== "undefined"
    ) {
      if (isAuthPath(window.location.pathname)) {
        markSession("signed-out");
      } else {
        rememberAuthReturnTo();
        leaveForLogin(getAuthRedirectPath());
      }
      clearPersistedQueryCache();
    }
    if (isStaleWorkspaceDenied(error)) {
      // The stored workspace is no longer accessible to this user (membership
      // removed): forget it and retry once so the server picks a valid default.
      localStorage.removeItem("selected-workspace-id");
      const retryConfig = { ...error.config, __workspaceRetried: true };
      retryConfig.headers = AxiosHeaders.from(error.config.headers);
      retryConfig.headers.delete("X-Workspace-Id");
      return api.request(retryConfig);
    }
    return Promise.reject(error);
  },
);

function isStaleWorkspaceDenied(error: unknown): error is AxiosError & {
  config: InternalAxiosRequestConfig;
} {
  if (typeof window === "undefined" || !axios.isAxiosError(error)) return false;
  const config = error.config as
    | (InternalAxiosRequestConfig & { __workspaceRetried?: boolean; selectedWorkspace?: boolean; retryWorkspace?: boolean })
    | undefined;
  // A request made for one workspace must not be answered from another one.
  if (!config?.selectedWorkspace || config.__workspaceRetried || config.retryWorkspace === false) return false;
  if (error.response?.status !== 403) return false;
  const message = (error.response.data as { message?: unknown } | undefined)?.message;
  if (typeof message !== "string" || !message.includes("Access denied for this workspace")) {
    return false;
  }
  const sent = config.headers?.get?.("X-Workspace-Id");
  return Boolean(sent) && sent === localStorage.getItem("selected-workspace-id");
}
