import type { AxiosInstance, AxiosRequestConfig } from "axios";

import type { TelegramInviteLinkAccount, TelegramInviteLinkOperation, TelegramInviteLinkOperationAdmission } from "@telegram-system/shared";
import type { ApiRequestScope, ScopeBoundRequestConfig } from "@/lib/http/api-client";
import type { TelegramInviteLink } from "@/lib/api-types";

// Keep the slow MTProto invite creation mutation visible to the user.
const createInviteLinkFeedbackConfig = {
  feedback: {
    title: "Creating invite link",
    loadingMessage: "Creating the invite link in Telegram…",
    successMessage: "Invite link created.",
    errorMessage: "Telegram could not create the invite link.",
  },
} as never;
export function createTelegramInviteLinkMaintenanceApi(api: AxiosInstance, quietMutationConfig: AxiosRequestConfig) {
  const path = "/telegram-channels/invite-link-operations";
  const operationPath = (id: string) => `${path}/${encodeURIComponent(id)}`;
  const readConfig = (scope: ApiRequestScope, signal?: AbortSignal): ScopeBoundRequestConfig => ({
    expectedScope: scope, signal, headers: { "X-Bypass-Response-Cache": "1" },
  });
  const writeConfig = (scope: ApiRequestScope): ScopeBoundRequestConfig => ({ ...quietMutationConfig, expectedScope: scope });
  return {
    listInviteLinkOperations: async (scope: ApiRequestScope, signal?: AbortSignal) =>
      (await api.get<TelegramInviteLinkOperation[]>(path, readConfig(scope, signal))).data,
    getInviteLinkOperation: async (scope: ApiRequestScope, id: string, signal?: AbortSignal) =>
      (await api.get<TelegramInviteLinkOperation>(operationPath(id), readConfig(scope, signal))).data,
    admitInviteLinkOperation: async (scope: ApiRequestScope, input: TelegramInviteLinkOperationAdmission) =>
      (await api.post<TelegramInviteLinkOperation>(path, input, writeConfig(scope))).data,
    cancelInviteLinkOperation: async (scope: ApiRequestScope, id: string) =>
      (await api.post<TelegramInviteLinkOperation>(`${operationPath(id)}/cancel`, undefined, writeConfig(scope))).data,
    retryInviteLinkOperation: async (scope: ApiRequestScope, id: string) =>
      (await api.post<TelegramInviteLinkOperation>(`${operationPath(id)}/retry`, undefined, writeConfig(scope))).data,
    inviteLinkAccounts: async (id: string, signal?: AbortSignal) =>
      (await api.get<TelegramInviteLinkAccount[]>(`/telegram-channels/${id}/invite-links/accounts`, { signal })).data,
    registerInviteLink: async (id: string, url: string) =>
      (
        await api.post<{ id: string; name: string; url: string }>(
          `/telegram-channels/${id}/invite-links/register`,
          { url },
          quietMutationConfig,
        )
      ).data,
    createInviteLink: async (
      id: string,
      payload: {
        title: string;
        mtprotoAccountId?: string;
        requestNeeded: boolean;
        expiresAt?: string;
        usageLimit?: number;
        monthlyFeeStars?: number;
      },
    ) =>
      (
        await api.post<TelegramInviteLink>(
          `/telegram-channels/${id}/invite-links/create`,
          payload,
          createInviteLinkFeedbackConfig,
        )
      ).data,
    refreshInactiveInviteLinks: async (id: string, mtprotoAccountId: string) =>
      (
        await api.post<{
          channelId: string;
          checkedLinks: number;
          replacedLinks: number;
          unavailableLinks: number;
          assignments: Record<string, unknown>;
          results: Array<{
            oldLinkId: string;
            newLinkId?: string;
            status: "active" | "replaced" | "unavailable";
          }>;
        }>(`/telegram-channels/${id}/invite-links/refresh-inactive`, {
          mtprotoAccountId,
        })
      ).data,
  };
}
