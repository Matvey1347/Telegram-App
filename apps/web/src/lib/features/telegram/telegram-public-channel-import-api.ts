import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  TelegramPublicChannelImportAdmission,
  TelegramPublicChannelImportOperation,
} from "@telegram-system/shared";
import type {
  ApiRequestScope,
  ScopeBoundRequestConfig,
} from "@/lib/http/api-client";

const path = "/telegram-channels/import-operations";
const operationPath = (operationId: string) =>
  `${path}/${encodeURIComponent(operationId)}`;

export function createTelegramPublicChannelImportApi(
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
  return {
    listPublicChannelImports: async (
      scope: ApiRequestScope,
      signal?: AbortSignal,
    ) =>
      (
        await api.get<TelegramPublicChannelImportOperation[]>(
          path,
          readConfig(scope, signal),
        )
      ).data,
    getPublicChannelImport: async (
      scope: ApiRequestScope,
      operationId: string,
      signal?: AbortSignal,
    ) =>
      (
        await api.get<TelegramPublicChannelImportOperation>(
          operationPath(operationId),
          readConfig(scope, signal),
        )
      ).data,
    admitPublicChannelImport: async (
      scope: ApiRequestScope,
      input: TelegramPublicChannelImportAdmission,
    ) =>
      (
        await api.post<TelegramPublicChannelImportOperation>(
          path,
          input,
          writeConfig(scope),
        )
      ).data,
    cancelPublicChannelImport: async (
      scope: ApiRequestScope,
      operationId: string,
    ) =>
      (
        await api.post<TelegramPublicChannelImportOperation>(
          `${operationPath(operationId)}/cancel`,
          undefined,
          writeConfig(scope),
        )
      ).data,
  };
}
