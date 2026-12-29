"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { admitAnew, useJobAdmission } from "@/hooks/use-job-admission";
import { telegramChannelsApi } from "@/lib/api";
import { workspaceJobEnd } from "@/lib/workspace-job-end";

/**
 * Hands the deletion of several posts, and of groups after them, to a server
 * job. The shared job layer shows the progress and the outcome and refreshes
 * the lists. Resolves once the server has the work; `onDeleted` gets the posts
 * that are gone if the page is still open at the end.
 */
export function usePostsDeleteJob(channelId: string) {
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
      payload: { postIds: string[]; groupIds?: string[] },
      onDeleted?: (postIds: Set<string>) => void,
    ) => {
      const job = await admit(
        `${channelId}:${JSON.stringify(payload)}`,
        admitAnew((key) =>
          telegramChannelsApi.deleteManagedPostsJob(channelId, payload, key),
        ),
      ).catch((error: Error) => {
        // The page words the server's refusal itself.
        throw error.cause ?? error;
      });
      if (!onDeleted) return;
      const signal = left.current?.signal;
      void workspaceJobEnd(client, job, signal).then((end) => {
        // Without the reasons nobody knows which posts are gone.
        const known =
          end?.status === "SUCCEEDED" ||
          (end?.status === "PARTIAL" && !end.failuresTruncated);
        if (!known || signal?.aborted) return;
        const kept = new Set(end.failures.map(({ stepKey }) => stepKey));
        onDeleted(new Set(payload.postIds.filter((id) => !kept.has(id))));
      });
    },
    [admit, channelId, client],
  );
}
