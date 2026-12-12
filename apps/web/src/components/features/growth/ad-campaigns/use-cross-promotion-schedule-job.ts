"use client";

import { useCallback, useRef } from "react";
import type { CreateCrossPromotionPlanPayload } from "@telegram-system/shared";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { useWorkspaceJobs } from "@/providers/workspace-jobs-provider";

/**
 * Hands a new mutual promotion to the server as a job: the posts are created
 * there whether or not this page stays open, and the shared job layer shows
 * the progress. See docs/architecture/SERVER_JOBS.md.
 */
export function useCrossPromotionScheduleJob() {
  const { track } = useWorkspaceJobs();
  // The key of a submit whose answer has not arrived. A repeat of the same
  // form gets the job of the first attempt instead of a second plan; a changed
  // form is another request. It is never stored: it lives for one submit.
  const unanswered = useRef<{ key: string; form: string } | null>(null);

  return useCallback(
    async (payload: CreateCrossPromotionPlanPayload) => {
      const form = JSON.stringify(payload);
      if (unanswered.current?.form !== form) {
        unanswered.current = { key: crypto.randomUUID(), form };
      }
      const { job } = await crossPromotionPlansApi.scheduleJob(
        payload,
        unanswered.current.key,
      );
      unanswered.current = null;
      track(job);
      return job;
    },
    [track],
  );
}
