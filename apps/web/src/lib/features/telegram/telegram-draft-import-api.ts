import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  TelegramDraftImportAdmission,
  TelegramDraftImportOperation,
} from "@telegram-system/shared";
import type {
  ApiRequestScope,
  ScopeBoundRequestConfig,
} from "@/lib/http/api-client";

const operationsPath = (channelId: string) =>
  `/telegram-channels/${encodeURIComponent(channelId)}/unified-import/draft-operations`;

const operationPath = (channelId: string, operationId: string) =>
  `${operationsPath(channelId)}/${encodeURIComponent(operationId)}`;

export function createTelegramDraftImportApi(
  api: AxiosInstance,
  silentFeedback: AxiosRequestConfig,
) {
  const statusRequest = (
    scope: ApiRequestScope,
    signal?: AbortSignal,
  ): ScopeBoundRequestConfig => ({
    expectedScope: scope,
    signal,
    headers: { "X-Bypass-Response-Cache": "1" },
  });
  const mutationRequest = (
    scope: ApiRequestScope,
  ): ScopeBoundRequestConfig => ({
    ...silentFeedback,
    expectedScope: scope,
  });
  return {
    admitDraftImport: async (
      channelId: string,
      payload: TelegramDraftImportAdmission,
      scope: ApiRequestScope,
    ) =>
      (
        await api.post<TelegramDraftImportOperation>(
          operationsPath(channelId),
          payload,
          mutationRequest(scope),
        )
      ).data,
    listDraftImports: async (
      channelId: string,
      scope: ApiRequestScope,
      signal?: AbortSignal,
    ) =>
      (
        await api.get<TelegramDraftImportOperation[]>(
          operationsPath(channelId),
          statusRequest(scope, signal),
        )
      ).data,
    getDraftImport: async (
      channelId: string,
      operationId: string,
      scope: ApiRequestScope,
      signal?: AbortSignal,
    ) =>
      (
        await api.get<TelegramDraftImportOperation>(
          operationPath(channelId, operationId),
          statusRequest(scope, signal),
        )
      ).data,
    cancelDraftImport: async (
      channelId: string,
      operationId: string,
      scope: ApiRequestScope,
    ) =>
      (
        await api.post<TelegramDraftImportOperation>(
          `${operationPath(channelId, operationId)}/cancel`,
          undefined,
          mutationRequest(scope),
        )
      ).data,
  };
}
