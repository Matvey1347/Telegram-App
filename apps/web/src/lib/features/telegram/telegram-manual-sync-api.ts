import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  TelegramManualSyncAdmission,
  TelegramManualSyncOperation,
  TelegramManualSyncOperationSummary,
} from "@telegram-system/shared";
import type { ApiRequestScope, ScopeBoundRequestConfig } from "@/lib/http/api-client";

const path = "/telegram-sync/manual-operations";
const detailPath = (id: string) => `${path}/${encodeURIComponent(id)}`;

export function createTelegramManualSyncApi(api: AxiosInstance, silent: AxiosRequestConfig) {
  const read = (scope: ApiRequestScope, signal?: AbortSignal): ScopeBoundRequestConfig => ({
    expectedScope: scope, signal, headers: { "X-Bypass-Response-Cache": "1" },
  });
  const write = (scope: ApiRequestScope): ScopeBoundRequestConfig => ({
    ...silent, expectedScope: scope,
  });
  return {
    listManualSyncOperations: async (scope: ApiRequestScope, signal?: AbortSignal) =>
      (await api.get<TelegramManualSyncOperationSummary[]>(path, read(scope, signal))).data,
    getManualSyncOperation: async (scope: ApiRequestScope, id: string, signal?: AbortSignal) =>
      (await api.get<TelegramManualSyncOperation>(detailPath(id), read(scope, signal))).data,
    admitManualSyncOperation: async (scope: ApiRequestScope, input: TelegramManualSyncAdmission) =>
      (await api.post<TelegramManualSyncOperation>(path, input, write(scope))).data,
    cancelManualSyncOperation: async (scope: ApiRequestScope, id: string) =>
      (await api.post<TelegramManualSyncOperation>(`${detailPath(id)}/cancel`, undefined, write(scope))).data,
  };
}
