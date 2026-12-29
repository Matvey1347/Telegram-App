"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, Download, LoaderCircle } from "lucide-react";
import {
  buildTelegramGptContextFilename,
  TELEGRAM_UNIFIED_IMPORT_INSTRUCTION,
  type TelegramUnifiedImportManifest,
  type TelegramUnifiedImportPreview,
  type WorkspaceJob,
} from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { WorkspaceJobProgress } from "@/components/ui/workspace-job-progress";
import { answerLost, useJobAdmission } from "@/hooks/use-job-admission";
import { safeApiErrorMessage } from "@/i18n/error-localization";
import { telegramChannelsApi, workspaceJobsApi } from "@/lib/api";
import { telegramPostsErrorText } from "@/lib/features/telegram/telegram-posts-i18n";
import { workspaceJobEnd } from "@/lib/workspace-job-end";
import { useAppToast } from "@/providers/toast-provider";
import { useUiText } from "@/i18n/ui-text";
import { useI18n } from "@/providers/i18n-provider";
import { useWorkspaceJobs } from "@/providers/workspace-jobs-provider";
import { parseUnifiedImportManifest } from "./unified-import-model";
import { ManagedPostsImportSource } from "./managed-posts-import-source";
import { withCurrentUnifiedImportInstruction } from "./unified-import-context-download";
import { UnifiedImportPreview } from "./unified-import-preview";
import {
  unifiedImportFailures,
  type UnifiedImportFailures,
} from "./unified-import-failures";

export function UnifiedImportModal({
  open,
  channelId,
  channelTitle,
  channelPhotoUrl,
  channelTelegramChatId,
  captionLengthMax = 1024,
  messageLengthMax = 4096,
  onClose,
  onApplied,
}: {
  open: boolean;
  channelId: string;
  channelTitle: string;
  channelPhotoUrl?: string | null;
  channelTelegramChatId?: string | null;
  captionLengthMax?: number;
  messageLengthMax?: number;
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const { pushToast } = useAppToast();
  const { locale, t } = useI18n();
  const client = useQueryClient();
  const admit = useJobAdmission();
  const { retry, track } = useWorkspaceJobs();
  const tx = useUiText();
  const [raw, setRaw] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<TelegramUnifiedImportPreview | null>(
    null,
  );
  // `job` changes with every outcome, so the preview opens at the first failure.
  const [failed, setFailed] = useState<{
    job: string;
    rows: UnifiedImportFailures;
  }>({ job: "", rows: {} });
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [asking, setAsking] = useState(false);
  const [running, setRunning] = useState<WorkspaceJob | null>(null);
  const [applyError, setApplyError] = useState("");
  // The job to go on with while nobody has changed the file it left.
  const [ended, setEnded] = useState<{ id: string; raw: string } | null>(null);
  // The last file that was sent, until its outcome is read. It has no marks
  // before that, so sent as a new job it would create the finished rows again:
  // it cannot be edited, and Import only reads the outcome. No `jobId` means
  // that the answer to the request did not come.
  const [sent, setSent] = useState<{
    raw: string;
    manifest: TelegramUnifiedImportManifest;
    hash: string;
    jobId: string | null;
  } | null>(null);
  const unread = sent?.raw === raw ? sent : null;
  const locked = Boolean(unread);
  const applyBusy = asking || Boolean(running);
  const shown = useRef(open);
  useEffect(() => {
    shown.current = open;
  }, [open]);
  const left = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, []);
  const [contextBusy, setContextBusy] = useState(false);
  const previewRequestId = useRef(0);
  const previewCounts = preview?.sections.reduce(
    (counts, section) => ({
      valid: counts.valid + section.validCount,
      invalid: counts.invalid + section.invalidCount,
    }),
    { valid: 0, invalid: 0 },
  );
  const parsed = useMemo(() => {
    if (!raw.trim()) return { manifest: null, error: "" };
    try {
      return { manifest: parseUnifiedImportManifest(raw, tx), error: "" };
    } catch (error) {
      return {
        manifest: null,
        error:
          error instanceof Error
            ? error.message
            : t("telegram.posts.import.invalidFile"),
      };
    }
  }, [raw, t, tx]);
  const resetPreview = () => {
    previewRequestId.current += 1;
    setPreview(null);
    setPreviewBusy(false);
    setPreviewError("");
  };
  const resetOutcome = () => {
    setFailed(({ job }) => ({ job, rows: {} }));
    setApplyError("");
  };

  useEffect(() => {
    const requestId = ++previewRequestId.current;
    if (!open || !parsed.manifest || applyBusy || locked) return;
    const timer = window.setTimeout(() => {
      setPreviewBusy(true);
      setPreviewError("");
      void telegramChannelsApi
        .previewUnifiedImport(channelId, parsed.manifest!)
        .then((nextPreview) => {
          if (previewRequestId.current !== requestId) return;
          setPreview(nextPreview);
        })
        .catch((error: unknown) => {
          if (previewRequestId.current !== requestId) return;
          setPreviewError(
            error instanceof Error
              ? error.message
              : t("telegram.posts.import.unifiedPreviewError"),
          );
        })
        .finally(() => {
          if (previewRequestId.current === requestId) setPreviewBusy(false);
        });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [applyBusy, channelId, locked, open, parsed.manifest, t]);

  const loadFile = async (file?: File) => {
    if (!file) return;
    setRaw(await file.text());
    setFileName(file.name);
    resetPreview();
    resetOutcome();
  };
  const downloadInstructionAndContext = async () => {
    if (contextBusy) return;
    setContextBusy(true);
    try {
      const serverBlob = await telegramChannelsApi.unifiedImportContext(channelId);
      const blob = await withCurrentUnifiedImportInstruction(serverBlob);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = buildTelegramGptContextFilename(channelTitle);
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      pushToast(t("telegram.posts.import.unifiedContextReady"), "success");
    } catch (error) {
      pushToast(
        error instanceof Error
          ? error.message
          : t("telegram.posts.import.unifiedContextError"),
        "error",
      );
    } finally {
      setContextBusy(false);
    }
  };
  const refusal = (error: unknown) =>
    safeApiErrorMessage(
      (error as Error | null)?.cause ?? error,
      locale,
      t,
      t("telegram.posts.import.unifiedApplyError"),
    );
  const apply = async () => {
    const manifest = unread?.manifest ?? parsed.manifest;
    const hash = unread?.hash ?? preview?.manifestHash;
    if (!manifest || !hash || (!unread && !preview?.valid)) return;
    const signal = left.current?.signal;
    const again = !unread && ended?.raw === raw ? ended.id : null;
    let begun = Boolean(unread?.jobId);
    setAsking(true);
    resetOutcome();
    setSent({ raw, manifest, hash, jobId: unread?.jobId ?? again });
    try {
      let job: WorkspaceJob;
      if (unread?.jobId) {
        job = await workspaceJobsApi.get(unread.jobId);
        track(job);
      } else if (again) job = await retry(again);
      // Not `admitAnew`: a job that has ended meanwhile did this file.
      else
        job = await admit(`${channelId}:${hash}`, (key) =>
          telegramChannelsApi.applyUnifiedImportJob(
            channelId,
            manifest,
            hash,
            key,
          ),
        );
      begun = true;
      setSent({ raw, manifest, hash, jobId: job.id });
      setAsking(false);
      setRunning(job);
      const end = await workspaceJobEnd(client, job, signal);
      if (signal?.aborted) return;
      // The job layer refreshes the lists too, so its failure stops nothing.
      await onApplied().catch(() => undefined);
      if (!end) throw new Error("The job cannot be read");
      if (end.status === "SUCCEEDED") {
        setSent(null);
        setRaw("");
        setFileName(null);
        resetPreview();
        setEnded(null);
        if (shown.current) onClose();
        return;
      }
      // The rows that are done come back marked: the next import, with the
      // failed ones corrected or not, leaves them alone.
      const outcome = await telegramChannelsApi.unifiedImportOutcome(
        channelId,
        end.id,
      );
      setSent(null);
      const marked = JSON.stringify(outcome.manifest, null, 2);
      setRaw(marked);
      setFileName(null);
      setEnded(end.canRetry ? { id: end.id, raw: marked } : null);
      setFailed({
        job: end.id,
        rows: unifiedImportFailures(
          outcome.manifest,
          end.failures,
          ({ error }) => telegramPostsErrorText(error, t),
        ),
      });
      setApplyError(
        end.status === "CANCELLED"
          ? t("telegram.posts.import.unifiedStopped")
          : end.failures.length
            ? t("telegram.posts.import.unifiedPartial", {
                count: end.progress.failed,
              })
            : refusal(end.error),
      );
    } catch (error) {
      if (signal?.aborted) return;
      const lost = begun || answerLost(error);
      if (!lost) setSent(null);
      setApplyError(
        lost ? t("telegram.posts.import.unifiedUnread") : refusal(error),
      );
    } finally {
      setAsking(false);
      setRunning(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("telegram.posts.import.unifiedTitle")}
      size="xl"
      loading={asking}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={contextBusy}
            onClick={() => void downloadInstructionAndContext()}
          >
            {contextBusy ? (
              <LoaderCircle className="animate-spin" size={16} />
            ) : (
              <Download size={16} />
            )}
            {t("telegram.posts.import.unifiedCopyAndDownload")}
          </Button>
          <Button type="button" variant="secondary" onClick={() => {
            void navigator.clipboard.writeText(TELEGRAM_UNIFIED_IMPORT_INSTRUCTION).then(
              () => pushToast(t("telegram.posts.import.dataCopied"), "success"),
              () => pushToast(t("telegram.posts.import.unifiedContextError"), "error"),
            );
          }}>
            <Copy size={16} /> {t("telegram.posts.import.copyEditorialInstructions")}
          </Button>
        </div>
        <ManagedPostsImportSource
          jsonOnly
          content={raw}
          fileName={fileName}
          disabled={applyBusy}
          locked={locked}
          onContent={(content) => {
            setRaw(content);
            resetPreview();
            resetOutcome();
          }}
          onFile={(file) => void loadFile(file)}
          onClear={() => {
            setRaw("");
            setFileName(null);
            resetPreview();
            resetOutcome();
          }}
          onCopyContent={() => {
            void navigator.clipboard.writeText(raw).then(
              () => pushToast(t("telegram.posts.import.dataCopied"), "success"),
              () =>
                pushToast(t("telegram.posts.import.dataCopyError"), "error"),
            );
          }}
        />
        {parsed.error ? (
          <p className="text-sm text-rose-400">{parsed.error}</p>
        ) : null}
        {previewBusy ? (
          <p
            role="status"
            className="inline-flex items-center gap-2 text-sm text-neutral-400"
          >
            <LoaderCircle className="animate-spin" size={16} />
            {t("telegram.posts.import.unifiedPreviewing")}
          </p>
        ) : null}
        {previewError ? (
          <p role="alert" className="text-sm text-rose-400">
            {previewError}
          </p>
        ) : null}
        {preview && parsed.manifest ? (
          <UnifiedImportPreview
            preview={preview}
            manifest={parsed.manifest}
            channelId={channelId}
            channelTitle={channelTitle}
            channelPhotoUrl={channelPhotoUrl}
            channelTelegramChatId={channelTelegramChatId}
            captionLengthMax={captionLengthMax}
            messageLengthMax={messageLengthMax}
            disabled={applyBusy || locked}
            key={failed.job}
            failed={failed.rows}
            onChange={(manifest) => {
              setRaw(JSON.stringify(manifest, null, 2));
              setFileName(null);
              previewRequestId.current += 1;
              setPreviewBusy(true);
              setPreviewError("");
              resetOutcome();
            }}
          />
        ) : null}
        {running ? (
          <div className="space-y-2">
            <p role="status" className="text-sm text-neutral-300">
              {t("telegram.posts.import.unifiedAccepted")}
            </p>
            <WorkspaceJobProgress summary={running} />
          </div>
        ) : null}
        {applyError ? (
          <p role="alert" className="text-sm text-rose-400">
            {applyError}
          </p>
        ) : null}
        <div className="sticky -bottom-4 z-10 flex items-center justify-between gap-3 border-t border-neutral-800 bg-neutral-900/95 px-1 py-3 backdrop-blur">
          {preview && !preview.valid && previewCounts ? (
            <p role="alert" className="text-sm text-rose-300">
              {t("telegram.posts.import.unifiedValid", previewCounts)}
            </p>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button
              type="button"
              loading={applyBusy}
              disabled={
                applyBusy || (!locked && (!preview?.valid || previewBusy))
              }
              onClick={() => void apply()}
            >
              {applyBusy ? null : <CheckCircle2 size={16} />}
              {t("common.import")}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
