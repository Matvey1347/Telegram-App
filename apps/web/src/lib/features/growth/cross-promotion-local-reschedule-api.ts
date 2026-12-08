import type {
  CrossPromotionRescheduleCommand,
  CrossPromotionLocalRescheduleReceipt,
  CrossPromotionNativeRescheduleOperation,
  CrossPromotionPlan,
} from "@telegram-system/shared";
import {
  api,
  silentFeedbackConfig,
  type ApiRequestScope,
  type ScopeBoundRequestConfig,
} from "@/lib/http/api-client";

const path = (id: string) =>
  `/cross-promotion-plans/${encodeURIComponent(id)}/local-reschedules`;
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

export const crossPromotionLocalRescheduleApi = {
  admit: async (
    scope: ApiRequestScope,
    planId: string,
    command: CrossPromotionRescheduleCommand,
  ) =>
    (
      await api.post<CrossPromotionLocalRescheduleReceipt>(
        path(planId),
        command,
        write(scope),
      )
    ).data,
  list: async (scope: ApiRequestScope, planId: string, signal?: AbortSignal) =>
    (
      await api.get<CrossPromotionLocalRescheduleReceipt[]>(
        path(planId),
        read(scope, signal),
      )
    ).data,
  detail: async (
    scope: ApiRequestScope,
    planId: string,
    id: string,
    signal?: AbortSignal,
  ) =>
    (
      await api.get<CrossPromotionLocalRescheduleReceipt>(
        `${path(planId)}/${encodeURIComponent(id)}`,
        read(scope, signal),
      )
    ).data,
  currentPlan: async (scope: ApiRequestScope, planId: string) =>
    (
      await api.get<CrossPromotionPlan>(
        `${path(planId)}/current-plan`,
        read(scope),
      )
    ).data,
};

const nativePath = (planId: string) =>
  `/cross-promotion-plans/${encodeURIComponent(planId)}/native-reschedules`;
export const crossPromotionNativeRescheduleApi = {
  admit: async (
    scope: ApiRequestScope,
    planId: string,
    command: CrossPromotionRescheduleCommand,
  ) =>
    (
      await api.post<CrossPromotionNativeRescheduleOperation>(
        nativePath(planId),
        command,
        write(scope),
      )
    ).data,
  list: async (scope: ApiRequestScope, planId: string, signal?: AbortSignal) =>
    (
      await api.get<CrossPromotionNativeRescheduleOperation[]>(
        nativePath(planId),
        read(scope, signal),
      )
    ).data,
  detail: async (
    scope: ApiRequestScope,
    planId: string,
    id: string,
    signal?: AbortSignal,
  ) =>
    (
      await api.get<CrossPromotionNativeRescheduleOperation>(
        `${nativePath(planId)}/${encodeURIComponent(id)}`,
        read(scope, signal),
      )
    ).data,
  cancel: async (scope: ApiRequestScope, planId: string, id: string) =>
    (
      await api.post<CrossPromotionNativeRescheduleOperation>(
        `${nativePath(planId)}/${encodeURIComponent(id)}/cancel`,
        undefined,
        write(scope),
      )
    ).data,
};
