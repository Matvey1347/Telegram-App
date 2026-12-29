"use client";

import type { QueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import {
  AD_FORMAT_SAVED_TIME_KEPT,
  AD_POST_MOVE_TOO_CLOSE,
  TELEGRAM_POSTS_ERROR_KEYS,
  type TelegramAdSaleEditWorkflowRequest,
  type WorkspaceJob,
} from "@telegram-system/shared";
import { useJobAdmission } from "@/hooks/use-job-admission";
import type { TranslationKey } from "@/i18n/catalog";
import { telegramAdSalesApi } from "@/lib/api";
import { workspaceJobEnd } from "@/lib/workspace-job-end";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useDealText } from "../use-deal-text";

/** How the window follows a save it has handed to the server. */
export type SaveFollow = {
  /** The server has the edit: the window may be closed. */
  onAccepted: () => void;
  /** Aborted when the window is gone. */
  signal?: AbortSignal;
};

/** The job of a save ended without saving everything. The shared job layer has announced it, the window says why. */
export class SaveStoppedError extends Error {}

/** A save that stored the new format of a placement and nothing after it; the message says so. */
export class SavedInPartError extends SaveStoppedError {
  constructor(
    message: string,
    readonly placementId: string,
  ) {
    super(message);
  }
}

/** Saves the edits of a deal as a job, whether or not the deal stays open, and tells how it ended. */
export function useAdSaleEditJob(queryClient: QueryClient) {
  const admit = useJobAdmission();
  const { t } = useDealText();
  const say = useOptionalI18n()?.t;
  const stoppedBy = useCallback(
    (job: WorkspaceJob | null): SaveStoppedError => {
      const { code = "", message, params } = job?.failures[0]?.error ?? {};
      if (code === AD_FORMAT_SAVED_TIME_KEPT) {
        return new SavedInPartError(
          t("dealCard.error.formatSavedTimeKept", {
            reason: String(params?.reason ?? ""),
          }),
          String(params?.placementId ?? ""),
        );
      }
      if (code === AD_POST_MOVE_TOO_CLOSE) {
        return new SaveStoppedError(t("dealCard.error.moveTooClose"));
      }
      const known = TELEGRAM_POSTS_ERROR_KEYS[
        code as keyof typeof TELEGRAM_POSTS_ERROR_KEYS
      ] as TranslationKey | undefined;
      // This code only says that a step failed; the message carries the reason.
      const text =
        known && say && code !== "AD_SALE_EDIT_FAILED"
          ? say(known, params)
          : message;
      return new SaveStoppedError(text || t("dealCard.error.save"));
    },
    [say, t],
  );
  return useCallback(
    async (
      saleId: string,
      edit: TelegramAdSaleEditWorkflowRequest,
      { onAccepted, signal }: SaveFollow,
    ) => {
      const job = await admit(`${saleId}:${JSON.stringify(edit)}`, (key) =>
        telegramAdSalesApi.saveSaleJob(saleId, edit, key),
      );
      onAccepted();
      const end = await workspaceJobEnd(queryClient, job, signal);
      if (signal?.aborted || end?.status === "SUCCEEDED") return null;
      return stoppedBy(end);
    },
    [admit, queryClient, stoppedBy],
  );
}
