"use client";

import { useCallback, useRef } from "react";
import axios from "axios";
import {
  WORKSPACE_JOB_ACTIVE_STATUSES,
  type CreateCrossPromotionPlanPayload,
  type WorkspaceJobAdmission,
} from "@telegram-system/shared";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { apiErrorMessage } from "@/lib/http/api-client";
import { createRequestCorrelationId } from "@/lib/http/transport";
import { useWorkspaceJobs } from "@/providers/workspace-jobs-provider";

// A refusal saved nothing. Only an answer that never came may have.
const refused = (error: unknown) =>
  axios.isAxiosError(error) &&
  Number(error.response?.status) >= 400 &&
  Number(error.response?.status) < 500;

/**
 * Hands work to the server as a job and the job to the shared job layer, which
 * shows the progress whether or not this page stays open. `request` names
 * what is asked. See docs/architecture/SERVER_JOBS.md.
 */
function useJobAdmission() {
  const { track } = useWorkspaceJobs();
  // Keys of requests whose answer has not arrived. A repeat of the same
  // request gets the job of the first attempt instead of a second one; a
  // changed request is another request. Never stored: a key lives one submit.
  const unanswered = useRef(new Map<string, string>());

  return useCallback(
    async (
      request: string,
      admit: (idempotencyKey: string) => Promise<WorkspaceJobAdmission>,
      workspaceId?: string,
    ) => {
      const key =
        unanswered.current.get(request) ?? createRequestCorrelationId();
      unanswered.current.set(request, key);
      try {
        const { job } = await admit(key);
        unanswered.current.delete(request);
        if (!workspaceId || localStorage.getItem("selected-workspace-id") === workspaceId) track(job);
        return job;
      } catch (error) {
        if (refused(error)) unanswered.current.delete(request);
        // Shown to the person: the server's reason, not the transport's.
        throw new Error(apiErrorMessage(error), { cause: error });
      }
    },
    [track],
  );
}

/** Creates the posts of a new mutual promotion as a job. */
export function useCrossPromotionScheduleJob() {
  const admit = useJobAdmission();
  return useCallback(
    (payload: CreateCrossPromotionPlanPayload, workspaceId?: string) =>
      admit(`${workspaceId ?? ""}:${JSON.stringify(payload)}`, (key) =>
        workspaceId ? crossPromotionPlansApi.scheduleJob(payload, key, workspaceId) : crossPromotionPlansApi.scheduleJob(payload, key),
      workspaceId),
    [admit],
  );
}

/** Replaces the posts of a saved plan with the edited ones, as a job. */
export function useCrossPromotionRescheduleJob() {
  const admit = useJobAdmission();
  return useCallback(
    (planId: string, payload: CreateCrossPromotionPlanPayload, workspaceId?: string) =>
      admit(`${workspaceId ?? ""}:${planId}:${JSON.stringify(payload)}`, (key) =>
        workspaceId ? crossPromotionPlansApi.rescheduleJob(planId, payload, key, workspaceId) : crossPromotionPlansApi.rescheduleJob(planId, payload, key),
      workspaceId),
    [admit],
  );
}

/** Replaces the posts of a saved plan with ones published at once, as a job. */
export function useCrossPromotionPublishNowJob() {
  const admit = useJobAdmission();
  return useCallback(
    (planId: string, payload: CreateCrossPromotionPlanPayload, workspaceId?: string) =>
      admit(`${workspaceId ?? ""}:${planId}:${JSON.stringify(payload)}`, (key) =>
        workspaceId ? crossPromotionPlansApi.publishNowJob(planId, payload, key, workspaceId) : crossPromotionPlansApi.publishNowJob(planId, payload, key),
      workspaceId),
    [admit],
  );
}

/** Edits partner posts of a saved plan in place, as a job. */
export function useCrossPromotionUpdatePublicationsJob() {
  const admit = useJobAdmission();
  return useCallback(
    (planId: string, publicationIds: string[], payload: CreateCrossPromotionPlanPayload) =>
      admit(`${planId}:${publicationIds.join()}:${JSON.stringify(payload)}`, (key) =>
        crossPromotionPlansApi.updatePublicationsJob(planId, publicationIds, payload, key),
      ),
    [admit],
  );
}

/** Creates the posts a saved draft still lacks as a job. */
export function useCrossPromotionResumeJob() {
  const admit = useJobAdmission();
  return useCallback(
    (planId: string) =>
      admit(planId, async (key) => {
        const admission = await crossPromotionPlansApi.resumeJob(planId, key);
        const ended = !WORKSPACE_JOB_ACTIVE_STATUSES.some(
          (status) => status === admission.job.status,
        );
        // The answer to an earlier press was lost and its job has ended
        // since. This press asks for a new attempt, not for that job again.
        return admission.replayed && ended
          ? crossPromotionPlansApi.resumeJob(
              planId,
              createRequestCorrelationId(),
            )
          : admission;
      }),
    [admit],
  );
}

/** Deletes a saved plan with its posts as a job; a repeat gets the same job. */
export function useCrossPromotionRemovalJob() {
  const admit = useJobAdmission();
  return useCallback(
    // The server tells a repeat by the plan, so it needs no key.
    (planId: string) =>
      admit(planId, () => crossPromotionPlansApi.removeJob(planId)),
    [admit],
  );
}
