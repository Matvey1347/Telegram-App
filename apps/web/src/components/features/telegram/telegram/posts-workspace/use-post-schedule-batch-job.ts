"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import type { ScheduleManagedPostsBatchItem } from "@telegram-system/shared";
import { admitAnew, useJobAdmission } from "@/hooks/use-job-admission";
import { telegramChannelsApi } from "@/lib/api";
import { workspaceJobEnd } from "@/lib/workspace-job-end";

/**
 * Plans posts of a channel as a server job, whether or not the page stays
 * open. The shared job layer shows the progress and the outcome and refreshes
 * the lists; the answer is the posts that still have no time, `null` when the
 * page was left before the end.
 */
export function usePostScheduleBatchJob(channelId: string) {
  const admit = useJobAdmission();
  const client = useQueryClient();
  const left = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, []);

  return useCallback(
    async (
      items: ScheduleManagedPostsBatchItem[],
      onAccepted?: () => void,
    ): Promise<Set<string> | null> => {
      const job = await admit(
        `${channelId}:${JSON.stringify(items)}`,
        admitAnew((key) =>
          telegramChannelsApi.scheduleManagedPostsBatchJob(
            channelId,
            { items },
            key,
          ),
        ),
      ).catch((error: Error) => {
        // The page words the server's refusal itself.
        throw error.cause ?? error;
      });
      onAccepted?.();
      const signal = left.current?.signal;
      const end = await workspaceJobEnd(client, job, signal);
      if (signal?.aborted) return null;
      if (end?.status === "SUCCEEDED") return new Set();
      // Without a reason for each post nobody knows which are done. All stay:
      // asking again for a post that has its time changes nothing.
      return new Set(
        end?.failures.length && end.status !== "CANCELLED"
          ? end.failures.map(({ stepKey }) => stepKey)
          : items.map(({ postId }) => postId),
      );
    },
    [admit, channelId, client],
  );
}
