import type {
  CreateCrossPromotionPlanPayload,
  AddCrossPromotionPendingPublicationPayload,
  UpdateCrossPromotionPlanDetails,
  CrossPromotionPlan,
  CrossPromotionSaveReport,
  CrossPromotionPublicationTimesMoveResponse,
  CrossPromotionPlanKind,
  PublicationConfirmationDelivery,
  WorkspaceJobAdmission,
} from "@telegram-system/shared";
import { api } from "@/lib/api";
import { silentFeedbackConfig, withFeedback } from "@/lib/http/api-client";

const basePath = "/cross-promotion-plans";

export const crossPromotionPlanKeys = {
  all: ["cross-promotion-plans"] as const,
  combined: ["cross-promotion-plans", "combined"] as const,
  detail: (id: string) => [...crossPromotionPlanKeys.all, "detail", id] as const,
  list: (kind: CrossPromotionPlanKind) =>
    [...crossPromotionPlanKeys.all, kind] as const,
};

export const crossPromotionPlansApi = {
  completePending: async (planId: string, pendingId: string, payload: AddCrossPromotionPendingPublicationPayload, workspaceId?: string) =>
    (await api.post<CrossPromotionPlan>(`${basePath}/${encodeURIComponent(planId)}/pending-placements/${encodeURIComponent(pendingId)}/publication`, payload,
      withFeedback({ feedback: { mode: "managed" }, ...(workspaceId ? { headers: { "X-Workspace-Id": workspaceId } } : {}) }))).data,
  dismissPending: async (planId: string, pendingId: string, successMessage: string) =>
    (await api.post<CrossPromotionPlan>(`${basePath}/${encodeURIComponent(planId)}/pending-placements/${encodeURIComponent(pendingId)}/dismiss`, undefined, withFeedback({ feedback: { successMessage } }))).data,
  listAll: async () => (await api.get<CrossPromotionPlan[]>(basePath)).data,
  get: async (id: string) => (await api.get<CrossPromotionPlan>(`${basePath}/${encodeURIComponent(id)}`)).data,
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
    workspaceId?: string,
  ) =>
    (
      await api.post<WorkspaceJobAdmission>(
        `${basePath}/schedule-jobs`,
        payload,
        withFeedback({
          headers: { "Idempotency-Key": idempotencyKey, ...(workspaceId ? { "X-Workspace-Id": workspaceId } : {}) },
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
    workspaceId?: string,
  ) =>
    (
      await api.post<WorkspaceJobAdmission>(
        `${basePath}/${id}/reschedule-jobs`,
        payload,
        withFeedback({
          headers: { "Idempotency-Key": idempotencyKey, ...(workspaceId ? { "X-Workspace-Id": workspaceId } : {}) },
          // Accepted is not done: the job's toast reports the posts.
          feedback: { mode: "silent" },
        }),
      )
    ).data,
  /** Takes a saved plan and starts the job that republishes it at once. */
  publishNowJob: async (
    id: string,
    payload: CreateCrossPromotionPlanPayload,
    idempotencyKey: string,
    workspaceId?: string,
  ) =>
    (
      await api.post<WorkspaceJobAdmission>(
        `${basePath}/${id}/publish-now-jobs`,
        payload,
        withFeedback({
          headers: { "Idempotency-Key": idempotencyKey, ...(workspaceId ? { "X-Workspace-Id": workspaceId } : {}) },
          // Accepted is not done: the job's toast reports the posts.
          feedback: { mode: "silent" },
        }),
      )
    ).data,
  /** Edits the named partner posts in place; one job, however many. */
  updatePublicationsJob: async (
    id: string,
    publicationIds: string[],
    payload: CreateCrossPromotionPlanPayload,
    idempotencyKey: string,
  ) =>
    (
      await api.post<WorkspaceJobAdmission>(
        `${basePath}/${id}/publication-update-jobs?${new URLSearchParams(
          publicationIds.map((item) => ["publicationId", item]),
        )}`,
        payload,
        withFeedback({
          headers: { "Idempotency-Key": idempotencyKey },
          // Accepted is not done: the job's toast reports the posts.
          feedback: { mode: "silent" },
        }),
      )
    ).data,
  movePublicationTimes: async (planId: string, publicationId: string, from: string, to: string) =>
    (await api.patch<CrossPromotionPublicationTimesMoveResponse>(
      `${basePath}/${encodeURIComponent(planId)}/publications/${encodeURIComponent(publicationId)}/times`, { from, to },
    )).data,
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
  /** Starts the job that republishes one partner post at once. */
  publishPublicationNowJob: async (
    id: string,
    publicationId: string,
    payload: CreateCrossPromotionPlanPayload,
    idempotencyKey: string,
  ) =>
    (
      await api.post<WorkspaceJobAdmission>(
        `${basePath}/${id}/publications/${encodeURIComponent(publicationId)}/publish-now-jobs`,
        payload,
        withFeedback({
          headers: { "Idempotency-Key": idempotencyKey },
          // Accepted is not done: the job's toast reports the posts.
          feedback: { mode: "silent" },
        }),
      )
    ).data,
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
  /** Saves a started promotion; new future partner posts are scheduled in Telegram by the same call. */
  updateCompleted: async (
    id: string,
    payload: CreateCrossPromotionPlanPayload,
  ) =>
    (
      await api.patch<
        CrossPromotionPlan & { saveReport?: CrossPromotionSaveReport }
      >(`${basePath}/${id}`, payload)
    ).data,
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
  /** Starts the job that removes the posts from Telegram, then the plan. */
  removeJob: async (id: string) =>
    (
      await api.delete<WorkspaceJobAdmission>(
        `${basePath}/${id}`,
        // Accepted is not done: the job's toast reports the outcome.
        withFeedback({ feedback: { mode: "silent" } }),
      )
    ).data,
};
