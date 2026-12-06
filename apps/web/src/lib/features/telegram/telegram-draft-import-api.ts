import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  TelegramDraftImportAdmission,
  TelegramDraftImportOperation,
} from "@telegram-system/shared";

const operationsPath = (channelId: string) =>
  `/telegram-channels/${encodeURIComponent(channelId)}/unified-import/draft-operations`;

const operationPath = (channelId: string, operationId: string) =>
  `${operationsPath(channelId)}/${encodeURIComponent(operationId)}`;

export function createTelegramDraftImportApi(
  api: AxiosInstance,
  silentFeedback: AxiosRequestConfig,
) {
  const statusRequest = (signal?: AbortSignal): AxiosRequestConfig => ({
    signal,
    headers: { "X-Bypass-Response-Cache": "1" },
  });
  return {
    admitDraftImport: async (
      channelId: string,
      payload: TelegramDraftImportAdmission,
    ) =>
      (
        await api.post<TelegramDraftImportOperation>(
          operationsPath(channelId),
          payload,
          silentFeedback,
        )
      ).data,
    listDraftImports: async (channelId: string, signal?: AbortSignal) =>
      (
        await api.get<TelegramDraftImportOperation[]>(
          operationsPath(channelId),
          statusRequest(signal),
        )
      ).data,
    getDraftImport: async (
      channelId: string,
      operationId: string,
      signal?: AbortSignal,
    ) =>
      (
        await api.get<TelegramDraftImportOperation>(
          operationPath(channelId, operationId),
          statusRequest(signal),
        )
      ).data,
    cancelDraftImport: async (channelId: string, operationId: string) =>
      (
        await api.post<TelegramDraftImportOperation>(
          `${operationPath(channelId, operationId)}/cancel`,
          undefined,
          silentFeedback,
        )
      ).data,
  };
}
