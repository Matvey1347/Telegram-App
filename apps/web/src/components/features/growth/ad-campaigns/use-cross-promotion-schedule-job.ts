"use client";

import { useCallback, useRef } from "react";
import axios from "axios";
import type { CreateCrossPromotionPlanPayload } from "@telegram-system/shared";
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
 * Hands a new mutual promotion to the server as a job: the posts are created
 * there whether or not this page stays open, and the shared job layer shows
 * the progress. See docs/architecture/SERVER_JOBS.md.
 */
export function useCrossPromotionScheduleJob() {
  const { track } = useWorkspaceJobs();
  // Keys of submits whose answer has not arrived, by form. A repeat of the
  // same form gets the job of the first attempt instead of a second plan; a
  // changed form is another request. Never stored: a key lives one submit.
  const unanswered = useRef(new Map<string, string>());

  return useCallback(
    async (payload: CreateCrossPromotionPlanPayload) => {
      const form = JSON.stringify(payload);
      const key = unanswered.current.get(form) ?? createRequestCorrelationId();
      unanswered.current.set(form, key);
      try {
        const { job } = await crossPromotionPlansApi.scheduleJob(payload, key);
        unanswered.current.delete(form);
        track(job);
        return job;
      } catch (error) {
        if (refused(error)) unanswered.current.delete(form);
        // The form shows this text: the server's reason, not the transport's.
        throw new Error(apiErrorMessage(error), { cause: error });
      }
    },
    [track],
  );
}
