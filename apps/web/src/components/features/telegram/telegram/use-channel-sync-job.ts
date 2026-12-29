"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  TelegramChannelSyncOutcome,
  WorkspaceJob,
} from "@telegram-system/shared";
import { admitAnew, useJobAdmission } from "@/hooks/use-job-admission";
import { useUiText } from "@/i18n/ui-text";
import { telegramChannelsApi, type TelegramChannelSyncNowPayload } from "@/lib/api";
import { workspaceJobEnd } from "@/lib/workspace-job-end";
import { useAppToast } from "@/providers/toast-provider";
import { summarizeSync } from "./channel-sync-summary";

/**
 * Hands the sync of a channel to a server job, so the page may be left. A page
 * that is still open when it ends also says what the sync brought.
 */
export function useChannelSyncJob({
  onAdmitted,
  onOutcome,
}: {
  onAdmitted: () => void;
  onOutcome?: (outcome: TelegramChannelSyncOutcome) => void;
}) {
  const tx = useUiText();
  const client = useQueryClient();
  const admit = useJobAdmission();
  const { pushToast } = useAppToast();
  const left = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, []);

  const tell = async (channelId: string, job: WorkspaceJob) => {
    const signal = left.current?.signal;
    const end = await workspaceJobEnd(client, job, signal);
    if (!end) return;
    // The shared job layer has told the outcome; this only adds the numbers.
    const outcome = await telegramChannelsApi
      .channelSyncOutcome(channelId, job.id)
      .catch(() => null);
    if (!outcome || signal?.aborted) return;
    onOutcome?.(outcome);
    pushToast(
      summarizeSync(outcome, tx),
      outcome.status === "success" ? "success" : "info",
      8000,
    );
  };

  return useMutation({
    mutationFn: ({
      channelId,
      payload,
    }: {
      channelId: string;
      payload: TelegramChannelSyncNowPayload;
    }) =>
      admit(
        JSON.stringify([channelId, payload]),
        admitAnew((key) =>
          telegramChannelsApi.syncChannelJob(channelId, payload, key),
        ),
      ),
    onSuccess: (job, { channelId }) => {
      onAdmitted();
      void tell(channelId, job);
    },
    onError: (error: Error) => pushToast(error.message, "error"),
  });
}
