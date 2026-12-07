import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  TelegramMixedChannelImportAdmission,
  TelegramMixedChannelImportOperation,
} from "@telegram-system/shared";
import type {
  ApiRequestScope,
  ScopeBoundRequestConfig,
} from "@/lib/http/api-client";
import { safeInviteImportResponse } from "./telegram-private-channel-import-api";

const path = "/telegram-channels/mixed-import-operations";
const operationPath = (id: string) => `${path}/${encodeURIComponent(id)}`;

export function createTelegramMixedChannelImportApi(
  api: AxiosInstance,
  silentFeedback: AxiosRequestConfig,
) {
  const read = (
    scope: ApiRequestScope,
    signal?: AbortSignal,
  ): ScopeBoundRequestConfig => ({
    expectedScope: scope,
    signal,
    headers: { "X-Bypass-Response-Cache": "1" },
  });
  const write = (scope: ApiRequestScope): ScopeBoundRequestConfig => ({
    ...silentFeedback,
    expectedScope: scope,
  });
  return {
    listMixedChannelImports: (scope: ApiRequestScope, signal?: AbortSignal) =>
      safeInviteImportResponse(
        api.get<TelegramMixedChannelImportOperation[]>(
          path,
          read(scope, signal),
        ),
      ),
    getMixedChannelImport: (
      scope: ApiRequestScope,
      id: string,
      signal?: AbortSignal,
    ) =>
      safeInviteImportResponse(
        api.get<TelegramMixedChannelImportOperation>(
          operationPath(id),
          read(scope, signal),
        ),
      ),
    admitMixedChannelImport: (
      scope: ApiRequestScope,
      input: TelegramMixedChannelImportAdmission,
    ) =>
      safeInviteImportResponse(
        api.post<TelegramMixedChannelImportOperation>(
          path,
          input,
          write(scope),
        ),
      ),
    cancelMixedChannelImport: (scope: ApiRequestScope, id: string) =>
      safeInviteImportResponse(
        api.post<TelegramMixedChannelImportOperation>(
          `${operationPath(id)}/cancel`,
          undefined,
          write(scope),
        ),
      ),
  };
}
