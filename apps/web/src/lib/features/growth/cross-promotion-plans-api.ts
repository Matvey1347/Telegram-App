import type {
  CreateCrossPromotionPlanPayload,
  UpdateCrossPromotionPlanDetails,
  CrossPromotionPlan,
  CrossPromotionPlanKind,
  CrossPromotionPublicationTimesMoveRequest,
  CrossPromotionPublicationTimesMoveResponse,
  CrossPromotionSchedulingProgress,
  PublicationConfirmationDelivery,
  WorkspaceJobAdmission,
} from "@telegram-system/shared";
import { api, streamProgressAction } from "@/lib/api";
import { silentFeedbackConfig, withFeedback } from "@/lib/http/api-client";

const basePath = "/cross-promotion-plans";

export const crossPromotionPlanKeys = {
  all: ["cross-promotion-plans"] as const,
  combined: ["cross-promotion-plans", "combined"] as const,
  list: (kind: CrossPromotionPlanKind) =>
    [...crossPromotionPlanKeys.all, kind] as const,
};

export const crossPromotionPlansApi = {
  listAll: async () => (await api.get<CrossPromotionPlan[]>(basePath)).data,
  list: async (kind: CrossPromotionPlanKind) =>
    (await api.get<CrossPromotionPlan[]>(basePath, { params: { kind } })).data,
  saveDraft: async (
    kind: CrossPromotionPlanKind,
    draft: Record<string, unknown>,
    id?: string,
  ) =>
    (
      await (id
        ? api.patch<CrossPromotionPlan>(`${basePath}/${id}/draft`, {
            kind,
            draft,
          })
        : api.post<CrossPromotionPlan>(`${basePath}/drafts`, { kind, draft }))
    ).data,
  /** Saves a new plan and starts the server job that creates its posts. */
  scheduleJob: async (
    payload: CreateCrossPromotionPlanPayload,
    idempotencyKey: string,
  ) =>
    (
      await api.post<WorkspaceJobAdmission>(
        `${basePath}/schedule-jobs`,
        payload,
        withFeedback({
          headers: { "Idempotency-Key": idempotencyKey },
          // Accepted is not done: the job's toast reports the posts, and the
          // form shows a refusal itself.
          feedback: { mode: "silent" },
        }),
      )
    ).data,
  /** Takes a saved plan for rescheduling and starts the job that rebuilds it. */
  rescheduleJob: async (
    id: string,
    payload: CreateCrossPromotionPlanPayload,
    idempotencyKey: string,
  ) =>
    (
      await api.post<WorkspaceJobAdmission>(
        `${basePath}/${id}/reschedule-jobs`,
        payload,
        withFeedback({
          headers: { "Idempotency-Key": idempotencyKey },
          // Accepted is not done: the job's toast reports the posts.
          feedback: { mode: "silent" },
        }),
      )
    ).data,
  replaceAndPublishNow: (
    id: string,
    payload: CreateCrossPromotionPlanPayload,
    onProgress: (
      item: CrossPromotionSchedulingProgress,
      current: number,
      total: number,
    ) => void,
  ) =>
    streamProgressAction<CrossPromotionPlan, CrossPromotionSchedulingProgress>(
      `${basePath}/${id}/publish-now-stream`,
      payload,
      onProgress,
    ),
  updatePublicationInTelegram: async (
    id: string,
    publicationId: string,
    payload: CreateCrossPromotionPlanPayload,
    onProgress: (
      item: CrossPromotionSchedulingProgress,
      current: number,
      total: number,
    ) => void = () => undefined,
  ) =>
    streamProgressAction<CrossPromotionPlan, CrossPromotionSchedulingProgress>(
      `${basePath}/${id}/publications/${publicationId}/telegram`,
      payload,
      onProgress,
      { method: "PATCH" },
    ),
  updatePublicationChannelSchedule: async (
    id: string,
    publicationId: string,
    channelId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) =>
    (
      await api.patch<CrossPromotionPlan>(
        `${basePath}/${id}/publications/${publicationId}/channels/${channelId}/schedule`,
        payload,
      )
    ).data,
  replacePublicationChannelSchedule: async (
    id: string,
    publicationId: string,
    channelId: string,
    payload: CreateCrossPromotionPlanPayload,
  ) =>
    (
      await api.post<CrossPromotionPlan>(
        `${basePath}/${id}/publications/${publicationId}/channels/${channelId}/replace-schedule`,
        payload,
      )
    ).data,
  replacePublicationAndPublishNow: (
    id: string,
    publicationId: string,
    payload: CreateCrossPromotionPlanPayload,
    onProgress: (
      item: CrossPromotionSchedulingProgress,
      current: number,
      total: number,
    ) => void,
  ) =>
    streamProgressAction<CrossPromotionPlan, CrossPromotionSchedulingProgress>(
      `${basePath}/${id}/publications/${publicationId}/publish-now-stream`,
      payload,
      onProgress,
    ),
  /** Starts the server job that creates the posts a saved draft lacks. */
  resumeJob: async (id: string, idempotencyKey: string) =>
    (
      await api.post<WorkspaceJobAdmission>(
        `${basePath}/${id}/resume-jobs`,
        undefined,
        withFeedback({
          headers: { "Idempotency-Key": idempotencyKey },
          // Accepted is not done: the job's toast reports the posts.
          feedback: { mode: "silent" },
        }),
      )
    ).data,
  sendToBot: async (id: string) =>
    (await api.post<PublicationConfirmationDelivery>(
      `${basePath}/${id}/send-to-bot`, undefined, silentFeedbackConfig,
    )).data,
  updateCompleted: async (
    id: string,
    payload: CreateCrossPromotionPlanPayload,
  ) => (await api.patch<CrossPromotionPlan>(`${basePath}/${id}`, payload)).data,
  updateDetails: async (
    id: string,
    details: UpdateCrossPromotionPlanDetails,
  ) =>
    (await api.patch<CrossPromotionPlan>(`${basePath}/${id}/details`, details))
      .data,
  mergeHistorical: async (id: string, sourcePlanId: string) =>
    (
      await api.post<CrossPromotionPlan>(`${basePath}/${id}/merge`, {
        sourcePlanId,
      })
    ).data,
  rename: async (id: string, title: string) =>
    (await api.patch<CrossPromotionPlan>(`${basePath}/${id}/title`, { title }))
      .data,
  refreshInviteLinkData: async (id: string) =>
    (
      await api.post<CrossPromotionPlan>(
        `${basePath}/${id}/refresh-invite-links`,
      )
    ).data,
  /** Moves one scheduled publication in place; a 409 body still lists the channels. */
  movePublicationTimes: async (
    id: string,
    publicationId: string,
    payload: CrossPromotionPublicationTimesMoveRequest,
  ) =>
    (
      await api.patch<CrossPromotionPublicationTimesMoveResponse>(
        `${basePath}/${id}/publications/${publicationId}/times`,
        payload,
        silentFeedbackConfig,
      )
    ).data,
  remove: async (id: string, silent = false): Promise<{ id: string }> =>
    (
      await api.delete<{ id: string }>(`${basePath}/${id}`, {
        feedback: silent ? { mode: "silent" } : undefined,
      } as never)
    ).data,
};
