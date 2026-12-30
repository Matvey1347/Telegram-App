"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ConsumerFinanceImportRun } from "@telegram-system/shared";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeSettingsCopy } from "@consumer-finance/web/components/i18n/settings";
import { useFinanceFeedback } from "@consumer-finance/web/components/ui/finance-feedback";
import { consumerFinancePortabilityApi } from "@consumer-finance/web/lib/api/consumer-finance-portability-api";
import {
  financeReplacementCommand,
  forgetFinanceReplacement,
  untoldFinanceImport,
} from "@consumer-finance/web/lib/finance-import-memory";
import {
  followFinanceImport,
  importRefusal,
  startFinanceImport,
} from "@consumer-finance/web/lib/finance-import-run";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";

/**
 * The import belongs to the server, this only starts it and shows it. Leaving the page stops the reading; the next
 * visit finds the running import, or tells the end the person has not seen.
 */
export function useFinanceImport({
  botId,
  locale,
  onResume,
  onDone,
}: {
  botId: string;
  locale: FinanceLocale;
  /** An import started before this page is still running. */
  onResume: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useFinanceFeedback();
  const [importing, setImporting] = useState(false);
  const [run, setRun] = useState<ConsumerFinanceImportRun | null>(null);
  const busy = useRef(false);
  const page = useRef<AbortController | null>(null);
  const stopping = useRef<{ wanted: boolean; runId: string | null }>({
    wanted: false,
    runId: null,
  });

  const [cancelling, setCancelling] = useState(false);

  const stop = (runId: string) =>
    consumerFinancePortabilityApi.cancelImport(botId, runId).catch(() => {
      // The import goes on and stays on the screen, so the person can press again.
      stopping.current.wanted = false;
      setCancelling(false);
    });

  /** `runId` is what this page waited for: another tab may have begun the next import. */
  const tell = async (
    ended: ConsumerFinanceImportRun | null,
    runId: string | null,
  ) => {
    const copy = financeSettingsCopy(locale);
    const untold = untoldFinanceImport(botId);
    if (untold.read() === runId) untold.write(null);
    if (ended?.state === "CANCELLED") return;
    if (ended?.state === "FAILED") {
      const reason = ended.error;
      pushToast(
        reason?.code === "FINANCE_IMPORT_CATEGORY_PREFERENCES_UNMATCHED"
          ? `${copy.importError}: ${copy.importCategoryPreferencesError}`
          : reason?.code === "FINANCE_ROLLBACK_SNAPSHOT_NOT_RESTORABLE"
            ? `${copy.importError}: ${copy.importBackupError}`
          : reason && reason.code !== "FINANCE_IMPORT_FAILED"
            ? `${copy.importError}: ${reason.path ? `${reason.path}: ` : ""}${reason.message}`
            : copy.importError,
        "error",
      );
      return;
    }
    if (ended?.mode === "REPLACE") forgetFinanceReplacement(botId);
    await queryClient.invalidateQueries({
      queryKey: consumerFinanceKeys.root(botId),
    });
    if (!ended?.result) {
      pushToast(copy.importUnread, "info", 10_000);
      return;
    }
    pushToast(
      `${copy.importComplete}. ${
        ended.result.duplicate
          ? copy.importDuplicate
          : `${copy.importedRecords}: ${ended.result.imported}`
      }`,
      "success",
    );
    onDone();
  };

  const follow = async (first: ConsumerFinanceImportRun) => {
    const { signal } = page.current!;
    untoldFinanceImport(botId).write(first.id);
    stopping.current.runId = first.id;
    setRun(first);
    if (stopping.current.wanted) void stop(first.id);
    const ended = await followFinanceImport(botId, first, setRun, signal);
    if (!signal.aborted) await tell(ended, first.id);
  };

  const carryOut = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    stopping.current = { wanted: false, runId: null };
    const { signal } = page.current!;
    setImporting(true);
    setCancelling(false);
    try {
      await work();
    } catch (error) {
      if (signal.aborted) return;
      const copy = financeSettingsCopy(locale);
      const refusal = importRefusal(error);
      const message =
        refusal?.code === "FINANCE_IMPORT_ALREADY_RUNNING"
          ? copy.importAlreadyRunning
          : [refusal?.path, refusal?.message].flat().filter(Boolean).join(": ");
      pushToast(
        message ? `${copy.importError}: ${message}` : copy.importError,
        "error",
      );
    } finally {
      if (!signal.aborted) {
        busy.current = false;
        setRun(null);
        setImporting(false);
      }
    }
  };

  const start = (file: File, mode: "ADD" | "REPLACE") =>
    carryOut(async () => {
      const { signal } = page.current!;
      const replacementCommand =
        mode === "REPLACE"
          ? await financeReplacementCommand(botId, file)
          : undefined;
      const started = await startFinanceImport({
        botId,
        file,
        mode,
        ...(replacementCommand ? { replacementCommand } : {}),
      });
      if (!started) {
        if (!signal.aborted) await tell(null, null);
      } else if (signal.aborted) {
        if (stopping.current.wanted) await stop(started.id);
        else untoldFinanceImport(botId).write(started.id);
      } else await follow(started);
    });

  const cancel = () => {
    if (stopping.current.wanted) return;
    stopping.current.wanted = true;
    setCancelling(true);
    if (stopping.current.runId) void stop(stopping.current.runId);
  };

  const resume = async (signal: AbortSignal) => {
    const found = await consumerFinancePortabilityApi
      .currentImport(botId)
      .catch(() => undefined);
    if (signal.aborted || busy.current || found === undefined) return;
    if (found?.state === "RUNNING") {
      onResume();
      await carryOut(() => follow(found));
      return;
    }
    const untold = untoldFinanceImport(botId).read();
    if (untold) await tell(found?.id === untold ? found : null, untold);
  };

  const latestResume = useRef(resume);
  useEffect(() => {
    latestResume.current = resume;
  });
  useEffect(() => {
    const visit = new AbortController();
    page.current = visit;
    busy.current = false;
    void latestResume.current(visit.signal);
    return () => visit.abort();
  }, [botId]);

  return { importing, cancelling, run, start, cancel };
}
