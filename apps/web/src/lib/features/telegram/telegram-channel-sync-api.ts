import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type {
  TelegramChannelSyncOutcome,
  TelegramWorkspaceManualSyncRequest,
  WorkspaceJobAdmission,
} from "@telegram-system/shared";
import type {
  TelegramChannelSyncNowPayload,
  TelegramChannelSyncSelection,
} from "../../api-types";

/** Reading channels from Telegram as server jobs. */
export function createTelegramChannelSyncApi(
  api: AxiosInstance,
  silentFeedbackConfig: AxiosRequestConfig,
) {
  return {
    /** Synchronizes every channel as a server job: it goes on when the page is closed. */
    syncWorkspaceChannelsJob: async (
      selection: TelegramChannelSyncSelection,
      idempotencyKey: string,
    ) =>
      (
        await api.post<WorkspaceJobAdmission>(
          "/telegram-sync/workspace-channels/jobs",
          { selection } satisfies TelegramWorkspaceManualSyncRequest,
          {
            ...silentFeedbackConfig,
            headers: { "Idempotency-Key": idempotencyKey },
          },
        )
      ).data,
    /** Synchronizes one channel as a server job: it goes on when the page is closed. */
    syncChannelJob: async (
      channelId: string,
      payload: TelegramChannelSyncNowPayload,
      idempotencyKey: string,
    ) =>
      (
        await api.post<WorkspaceJobAdmission>(
          `/telegram-channels/${channelId}/sync-jobs`,
          payload,
          {
            ...silentFeedbackConfig,
            headers: { "Idempotency-Key": idempotencyKey },
          },
        )
      ).data,
    /** What a finished sync brought. `null`: it ended before it could tell. */
    channelSyncOutcome: async (channelId: string, jobId: string) =>
      (
        await api.get<TelegramChannelSyncOutcome | null>(
          `/telegram-channels/${channelId}/sync-jobs/${jobId}/outcome`,
        )
      ).data,
  };
}
