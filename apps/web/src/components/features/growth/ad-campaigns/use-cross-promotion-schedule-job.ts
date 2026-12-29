"use client";

import { useCallback } from "react";
import type { CreateCrossPromotionPlanPayload } from "@telegram-system/shared";
import { admitAnew, useJobAdmission } from "@/hooks/use-job-admission";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";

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

/** Replaces one partner post of a saved plan with a copy published at once, as a job. */
export function useCrossPromotionPublishPublicationNowJob() {
  const admit = useJobAdmission();
  return useCallback(
    (planId: string, publicationId: string, payload: CreateCrossPromotionPlanPayload) =>
      admit(`${planId}:${publicationId}:${JSON.stringify(payload)}`, (key) =>
        crossPromotionPlansApi.publishPublicationNowJob(planId, publicationId, payload, key),
      ),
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
      admit(
        planId,
        admitAnew((key) => crossPromotionPlansApi.resumeJob(planId, key)),
      ),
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
