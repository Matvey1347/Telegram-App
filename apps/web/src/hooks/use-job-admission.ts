"use client";

import { useCallback, useRef } from "react";
import axios from "axios";
import {
  TELEGRAM_POSTS_ERROR_KEYS,
  WORKSPACE_JOB_ACTIVE_STATUSES,
  type WorkspaceJobAdmission,
} from "@telegram-system/shared";
import type { TranslationKey } from "@/i18n/catalog";
import { apiErrorMessage } from "@/lib/http/api-client";
import { createRequestCorrelationId } from "@/lib/http/transport";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useWorkspaceJobs } from "@/providers/workspace-jobs-provider";

// A refusal saved nothing. Only an answer that never came may have.
const refused = (error: unknown) =>
  axios.isAxiosError(error) &&
  Number(error.response?.status) >= 400 &&
  Number(error.response?.status) < 500;

/** The server may have taken the work although this page did not hear it. */
export const answerLost = (error: unknown) =>
  !refused((error as Error | null)?.cause ?? error);

/** The catalog text of a refusal the page knows by its code. */
const refusalKey = (error: unknown) => {
  const code = axios.isAxiosError(error) ? error.response?.data?.code : null;
  return TELEGRAM_POSTS_ERROR_KEYS[
    code as keyof typeof TELEGRAM_POSTS_ERROR_KEYS
  ] as TranslationKey | undefined;
};

/**
 * Hands work to the server as a job and the job to the shared job layer, which
 * shows the progress whether or not this page stays open. `request` names
 * what is asked. See docs/architecture/SERVER_JOBS.md.
 */
export function useJobAdmission() {
  const { track } = useWorkspaceJobs();
  const translate = useOptionalI18n()?.t;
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
        const known = refusalKey(error);
        throw new Error(
          known && translate ? translate(known) : apiErrorMessage(error),
          { cause: error },
        );
      }
    },
    [track, translate],
  );
}

/**
 * For work that may be asked for again. When the answer to an earlier press
 * was lost and its job has ended since, this press asks for a new attempt, not
 * for that job again.
 */
export const admitAnew =
  (admit: (idempotencyKey: string) => Promise<WorkspaceJobAdmission>) =>
  async (key: string) => {
    const admission = await admit(key);
    const ended = !WORKSPACE_JOB_ACTIVE_STATUSES.some(
      (status) => status === admission.job.status,
    );
    return admission.replayed && ended
      ? admit(createRequestCorrelationId())
      : admission;
  };
