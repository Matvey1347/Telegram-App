import type {
  MutualPromotionActivationOperation,
  MutualPromotionActivationReceipt,
} from "@telegram-system/shared";
import {
  api,
  silentFeedbackConfig,
  type ApiRequestScope,
  type ScopeBoundRequestConfig,
} from "@/lib/http/api-client";

const path = "/mutual-promotion-folders";
const operationsPath = `${path}/activation-operations`;
const read = (
  scope: ApiRequestScope,
  signal?: AbortSignal,
): ScopeBoundRequestConfig => ({
  expectedScope: scope,
  signal,
  headers: { "X-Bypass-Response-Cache": "1" },
});

const write = (scope: ApiRequestScope): ScopeBoundRequestConfig => ({
  ...silentFeedbackConfig,
  expectedScope: scope,
});

export const mutualPromotionActivationApi = {
  start: async (
    scope: ApiRequestScope,
    folderId: string,
    clientCommandId: string,
  ) =>
    (
      await api.post<MutualPromotionActivationReceipt>(
        `${path}/${encodeURIComponent(folderId)}/activation-operations`,
        { clientCommandId },
        write(scope),
      )
    ).data,
  history: async (scope: ApiRequestScope, signal?: AbortSignal) =>
    (
      await api.get<MutualPromotionActivationOperation[]>(
        operationsPath,
        read(scope, signal),
      )
    ).data,
  detail: async (scope: ApiRequestScope, id: string, signal?: AbortSignal) =>
    (
      await api.get<MutualPromotionActivationOperation>(
        `${operationsPath}/${encodeURIComponent(id)}`,
        read(scope, signal),
      )
    ).data,
};
