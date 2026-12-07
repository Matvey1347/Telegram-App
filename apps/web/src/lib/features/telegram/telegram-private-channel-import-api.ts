import {
  isAxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from "axios";
import type {
  TelegramPrivateChannelImportAdmission,
  TelegramPrivateChannelImportOperation,
} from "@telegram-system/shared";
import type {
  ApiRequestScope,
  ScopeBoundRequestConfig,
} from "@/lib/http/api-client";

const path = "/telegram-channels/private-import-operations";
const operationPath = (operationId: string) =>
  `${path}/${encodeURIComponent(operationId)}`;
export const PRIVATE_IMPORT_COMMAND_EXPIRED =
  "TELEGRAM_PRIVATE_CHANNEL_IMPORT_COMMAND_EXPIRED";
export const MIXED_IMPORT_COMMAND_EXPIRED =
  "TELEGRAM_MIXED_CHANNEL_IMPORT_COMMAND_EXPIRED";

export class PrivateChannelImportRequestError extends Error {
  constructor(
    readonly status?: number,
    readonly code?:
      | typeof PRIVATE_IMPORT_COMMAND_EXPIRED
      | typeof MIXED_IMPORT_COMMAND_EXPIRED
      | "ERR_CANCELED",
  ) {
    super("Private channel import request failed");
    this.name = "PrivateChannelImportRequestError";
  }
}

export async function safeInviteImportResponse<T>(
  request: Promise<AxiosResponse<T>>,
): Promise<T> {
  try {
    return (await request).data;
  } catch (error) {
    if (!isAxiosError<{ code?: unknown }>(error)) {
      throw new PrivateChannelImportRequestError();
    }
    const code =
      error.response?.data?.code === PRIVATE_IMPORT_COMMAND_EXPIRED ||
      error.response?.data?.code === MIXED_IMPORT_COMMAND_EXPIRED
        ? error.response.data.code
        : error.code === "ERR_CANCELED"
          ? "ERR_CANCELED"
          : undefined;
    throw new PrivateChannelImportRequestError(error.response?.status, code);
  }
}

export function createTelegramPrivateChannelImportApi(
  api: AxiosInstance,
  silentFeedback: AxiosRequestConfig,
) {
  const readConfig = (
    scope: ApiRequestScope,
    signal?: AbortSignal,
  ): ScopeBoundRequestConfig => ({
    expectedScope: scope,
    signal,
    headers: { "X-Bypass-Response-Cache": "1" },
  });
  const writeConfig = (scope: ApiRequestScope): ScopeBoundRequestConfig => ({
    ...silentFeedback,
    expectedScope: scope,
  });
  const control = (
    scope: ApiRequestScope,
    operationId: string,
    action: "cancel" | "check",
  ) =>
    safeInviteImportResponse(
      api.post<TelegramPrivateChannelImportOperation>(
        `${operationPath(operationId)}/${action}`,
        undefined,
        writeConfig(scope),
      ),
    );

  return {
    listPrivateChannelImports: (scope: ApiRequestScope, signal?: AbortSignal) =>
      safeInviteImportResponse(
        api.get<TelegramPrivateChannelImportOperation[]>(
          path,
          readConfig(scope, signal),
        ),
      ),
    getPrivateChannelImport: (
      scope: ApiRequestScope,
      operationId: string,
      signal?: AbortSignal,
    ) =>
      safeInviteImportResponse(
        api.get<TelegramPrivateChannelImportOperation>(
          operationPath(operationId),
          readConfig(scope, signal),
        ),
      ),
    admitPrivateChannelImport: (
      scope: ApiRequestScope,
      input: TelegramPrivateChannelImportAdmission,
    ) =>
      safeInviteImportResponse(
        api.post<TelegramPrivateChannelImportOperation>(
          path,
          input,
          writeConfig(scope),
        ),
      ),
    cancelPrivateChannelImport: (scope: ApiRequestScope, operationId: string) =>
      control(scope, operationId, "cancel"),
    checkPrivateChannelImport: (scope: ApiRequestScope, operationId: string) =>
      control(scope, operationId, "check"),
  };
}
