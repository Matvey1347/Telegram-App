"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  StructuredApiError,
  WorkspaceJob,
  WorkspaceJobAdmission,
} from "@telegram-system/shared";
import { useJobAdmission } from "@/hooks/use-job-admission";
import { safeApiErrorMessage } from "@/i18n/error-localization";
import type { TranslationKey } from "@/i18n/catalog";
import { telegramChannelsApi } from "@/lib/api";
import { workspaceJobEnd } from "@/lib/workspace-job-end";
import { useI18n } from "@/providers/i18n-provider";
import { useWorkspaceJobs } from "@/providers/workspace-jobs-provider";

export type FileImportEnd = {
  status: WorkspaceJob["status"];
  /** Places of the finished rows among the ones that were sent. */
  done: Set<number>;
  failed: { index: number; error: StructuredApiError }[];
  failedCount: number;
  /** Why the import did not begin, when no row was tried. */
  error: StructuredApiError | null;
};

type Sent = {
  /** The rows as they would be sent again: their text names the request. */
  file: string;
  job: WorkspaceJob;
  /** Where each of these rows was in the file of the job. */
  places: number[];
  /** Without its outcome nobody knows which rows are done. */
  read: boolean;
};

/**
 * Imports a file of rows as a server job, so the window and the page may be
 * closed. While they are open the answer says which rows are done. The same
 * rows are never sent as another job as long as the first one may have done
 * them: a lost outcome is read again, and what is left goes on in that job.
 */
export function useFileImportJob<Row>(
  channelId: string,
  admitRows: (
    rows: Row[],
    idempotencyKey: string,
  ) => Promise<WorkspaceJobAdmission>,
  failure: TranslationKey,
) {
  const client = useQueryClient();
  const admit = useJobAdmission();
  const { retry } = useWorkspaceJobs();
  const { locale, t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [running, setRunning] = useState<WorkspaceJob | null>(null);
  const [error, setError] = useState("");
  const sent = useRef<Sent | null>(null);
  const left = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, [channelId]);

  /** `scope` is what else decides how the rows are imported. */
  const run = async (
    rows: Row[],
    scope: unknown = null,
  ): Promise<FileImportEnd | null> => {
    const signal = left.current?.signal;
    const fileOf = (left: Row[]) => JSON.stringify([channelId, scope, left]);
    const file = fileOf(rows);
    const known = sent.current?.file === file ? sent.current : null;
    let begun = Boolean(known && !known.read);
    setAsking(true);
    setError("");
    try {
      let job: WorkspaceJob;
      let places = rows.map((_, index) => index);
      if (known && (!known.read || known.job.canRetry)) {
        job = known.read ? await retry(known.job.id) : known.job;
        places = known.places;
      } else job = await admit(file, (key) => admitRows(rows, key));
      begun = true;
      sent.current = { file, job, places, read: false };
      setAsking(false);
      setRunning(job);
      const end = await workspaceJobEnd(client, job, signal);
      if (signal?.aborted) return null;
      if (!end) throw new Error("The job cannot be read");
      const finished = new Set(
        end.status === "SUCCEEDED"
          ? places
          : (await telegramChannelsApi.fileImportOutcome(channelId, end.id))
              .done,
      );
      if (signal?.aborted) return null;
      const isLeft = (_: unknown, index: number) =>
        !finished.has(places[index]);
      sent.current = {
        file: fileOf(rows.filter(isLeft)),
        job: end,
        places: places.filter(isLeft),
        read: true,
      };
      return {
        status: end.status,
        done: new Set(
          rows.flatMap((row, index) => (isLeft(row, index) ? [] : [index])),
        ),
        failed: end.failures.flatMap(({ stepKey, error }) => {
          const index = places.indexOf(Number(stepKey));
          return index < 0 ? [] : [{ index, error }];
        }),
        failedCount: end.progress.failed,
        error: end.error,
      };
    } catch (thrown) {
      if (signal?.aborted) return null;
      setError(
        begun
          ? t("telegram.posts.import.unifiedUnread")
          : safeApiErrorMessage(
              (thrown as Error | null)?.cause ?? thrown,
              locale,
              t,
              t(failure),
            ),
      );
      return null;
    } finally {
      setAsking(false);
      setRunning(null);
    }
  };

  return {
    run,
    asking,
    running,
    busy: asking || Boolean(running),
    error,
    setError,
  };
}
