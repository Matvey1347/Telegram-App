import type {
  CrossPromotionDirectOperation,
  CrossPromotionDirectOperationReceipt,
  CrossPromotionDirectOperationSummary,
  StartCrossPromotionDirectOperation,
} from "@telegram-system/shared";
import {
  api,
  silentFeedbackConfig,
  type ApiRequestScope,
  type ScopeBoundRequestConfig,
} from "@/lib/http/api-client";

const path = "/cross-promotion-plans/direct-operations";
const detailPath = (id: string) => `${path}/${encodeURIComponent(id)}`;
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

export const crossPromotionDirectOperationsApi = {
  start: async (
    scope: ApiRequestScope,
    payload: StartCrossPromotionDirectOperation,
  ) =>
    (
      await api.post<CrossPromotionDirectOperationReceipt>(
        path,
        payload,
        write(scope),
      )
    ).data,
  history: async (scope: ApiRequestScope, signal?: AbortSignal) =>
    (
      await api.get<CrossPromotionDirectOperationSummary[]>(
        path,
        read(scope, signal),
      )
    ).data,
  detail: async (scope: ApiRequestScope, id: string, signal?: AbortSignal) =>
    (
      await api.get<CrossPromotionDirectOperation>(
        detailPath(id),
        read(scope, signal),
      )
    ).data,
  check: async (scope: ApiRequestScope, id: string) =>
    (
      await api.post<CrossPromotionDirectOperation>(
        `${detailPath(id)}/check`,
        undefined,
        write(scope),
      )
    ).data,
};
