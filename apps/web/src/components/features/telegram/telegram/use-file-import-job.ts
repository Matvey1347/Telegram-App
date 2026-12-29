"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  StructuredApiError,
  WorkspaceJob,
  WorkspaceJobAdmission,
} from "@telegram-system/shared";
import { answerLost, useJobAdmission } from "@/hooks/use-job-admission";
import { safeApiErrorMessage } from "@/i18n/error-localization";
import type { TranslationKey } from "@/i18n/catalog";
import { telegramChannelsApi, workspaceJobsApi } from "@/lib/api";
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
  /** No job means that the answer to the request did not come. */
  job: { id: string; canRetry: boolean } | null;
  /** Where each of these rows was in the file of the job. */
  places: number[];
  /** Without its outcome nobody knows which rows are done. */
  read: boolean;
};

/**
 * Imports a file of rows as a server job, so the window and the page may be
 * closed. While they are open the answer says which rows are done. As long as
 * nobody knows that, the window keeps the rows from being edited (`isUnread`)
 * and the next run only reads the outcome: a changed file would create the
 * finished rows again. What is left then goes on in the same job.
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
  const { retry, track } = useWorkspaceJobs();
  const { locale, t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [running, setRunning] = useState<WorkspaceJob | null>(null);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const left = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, [channelId]);

  const fileOf = (rows: Row[], scope: unknown = null) =>
    JSON.stringify([channelId, scope, rows]);
  const isUnread = (rows: Row[], scope?: unknown) =>
    Boolean(sent && !sent.read && sent.file === fileOf(rows, scope));

  /** `scope` is what else decides how the rows are imported. */
  const run = async (
    rows: Row[],
    scope: unknown = null,
  ): Promise<FileImportEnd | null> => {
    const signal = left.current?.signal;
    const file = fileOf(rows, scope);
    const known = sent?.file === file ? sent : null;
    const unread = known && !known.read ? known : null;
    const again = known?.read && known.job?.canRetry ? known : null;
    const places =
      (unread ?? again)?.places ?? rows.map((_, index) => index);
    let begun = Boolean(unread?.job);
    setAsking(true);
    setError("");
    const wait = (job: Sent["job"]) =>
      setSent({ file, job, places, read: false });
    wait((unread ?? again)?.job ?? null);
    try {
      let job: WorkspaceJob;
      if (unread?.job) {
        job = await workspaceJobsApi.get(unread.job.id);
        track(job);
      } else if (again?.job) job = await retry(again.job.id);
      else job = await admit(file, (key) => admitRows(rows, key));
      begun = true;
      wait(job);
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
      setSent({
        file: fileOf(rows.filter(isLeft), scope),
        job: end,
        places: places.filter(isLeft),
        read: true,
      });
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
      const lost = begun || answerLost(thrown);
      if (!lost) setSent(null);
      setError(
        lost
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
    isUnread,
    asking,
    running,
    busy: asking || Boolean(running),
    error,
    setError,
  };
}
