"use client";

import axios from "axios";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  TELEGRAM_SYSTEM_BOT_IMPORT_ACTIVE_ERROR_CODE,
  TELEGRAM_SYSTEM_BOT_NOT_LISTENING_ERROR_CODE,
  type TelegramSystemBotPostDraft,
  type TelegramSystemBotPostImportMode,
  type TelegramSystemBotPostImportStatus,
} from "@telegram-system/shared";
import { telegramSystemBotApi } from "@/lib/api";
import { useTelegramSystemBotImportConflict } from "@/providers/telegram-system-bot-import-conflict-provider";
import {
  announceStoredPostImport,
  importedValue,
  type ImportedValue,
  type PostImportFlowErrorCopy,
  nextPostImportStart,
  onStoredPostImport,
  postImportStorageKey,
  publishPollTerminal,
  readPostImportOnce,
  subscribeToPollLease,
} from "./telegram-post-import-poll-coordinator";

type ActionStatus = "idle" | "working" | "waiting" | "done";

export function useTelegramSystemBotPostFlow<
  M extends TelegramSystemBotPostImportMode,
>({
  mode,
  workspaceId,
  botUsername,
  onImported,
  previewDraft,
  onPreviewSent,
  errorCopy,
  recoveryKey,
  ownImport = false,
  importContext,
  enabled = true,
  openBotOnStart = false,
}: {
  mode: M;
  workspaceId?: string | null;
  botUsername?: string | null;
  onImported?: (
    value: ImportedValue<M>,
    workflowId: string,
  ) => void | Promise<void>;
  previewDraft?: TelegramSystemBotPostDraft | null;
  onPreviewSent?: () => void | Promise<void>;
  errorCopy?: PostImportFlowErrorCopy;
  recoveryKey?: string;
  /** The import is stored for `recoveryKey` alone: no other owner sees, replaces or receives it. */
  ownImport?: boolean;
  importContext?: string;
  enabled?: boolean;
  openBotOnStart?: boolean;
}) {
  const confirmImportReplacement = useTelegramSystemBotImportConflict();
  const activeError = errorCopy?.active;
  const readError = errorCopy?.read;
  const startError = errorCopy?.start;
  const cancelError = errorCopy?.cancel;
  const previewError = errorCopy?.preview;
  const recoveryOwner = recoveryKey?.trim() || undefined;
  const latest = useRef({ mode, onImported, onPreviewSent, previewDraft });
  const pollInstanceId = useRef(Symbol("telegram-post-import-poller"));
  const [leaseVersion, setLeaseVersion] = useState(0);
  const [storedVersion, setStoredVersion] = useState(0);
  useEffect(() => {
    latest.current = { mode, onImported, onPreviewSent, previewDraft };
  }, [mode, onImported, onPreviewSent, previewDraft]);
  const checkingRef = useRef(false);
  const recoveryAttemptedWorkflowRef = useRef("");
  const pollDeadlineRef = useRef(0);
  const pollStartedAtRef = useRef(0);
  const workflowIdRef = useRef("");
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const key =
    workspaceId && (!ownImport || recoveryOwner)
      ? postImportStorageKey(
          workspaceId,
          mode,
          ownImport ? recoveryOwner : undefined,
        )
      : undefined;
  const keyRef = useRef(key);
  const [workflowId, setWorkflowId] = useState("");
  const [importStatus, setImportStatus] = useState<ActionStatus>("idle");
  const [terminalStatus, setTerminalStatus] =
    useState<TelegramSystemBotPostImportStatus | null>(null);
  const [sendStatus, setSendStatus] = useState<ActionStatus>("idle");
  const [error, setError] = useState("");
  const [notListening, setNotListening] = useState(false);
  const [dots, setDots] = useState(1);

  const clearWorkflow = useCallback(
    (status?: TelegramSystemBotPostImportStatus) => {
      const currentKey = keyRef.current;
      const currentWorkflowId = workflowIdRef.current;
      if (
        currentKey &&
        window.localStorage.getItem(currentKey) === currentWorkflowId
      ) {
        window.localStorage.removeItem(currentKey);
        window.localStorage.removeItem(`${currentKey}:owner`);
      }
      workflowIdRef.current = "";
      pollDeadlineRef.current = 0;
      pollStartedAtRef.current = 0;
      setWorkflowId("");
      if (status) setTerminalStatus(status);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const storedOwner = key
        ? window.localStorage.getItem(`${key}:owner`)
        : null;
      const ownsRecovery = !recoveryOwner || storedOwner === recoveryOwner;
      const restored =
        key && ownsRecovery ? window.localStorage.getItem(key) || "" : "";
      keyRef.current = key;
      checkingRef.current = false;
      pollStartedAtRef.current = restored ? Date.now() : 0;
      pollDeadlineRef.current = restored ? Date.now() + 120_000 : 0;
      workflowIdRef.current = restored;
      setWorkflowId(restored);
      setImportStatus(restored ? "waiting" : "idle");
      setTerminalStatus(null);
      setError("");
    });
    return () => {
      cancelled = true;
    };
  }, [key, recoveryOwner, storedVersion]);

  // A window closed before its start was answered stores the import later; the one opened instead takes it over.
  useEffect(() => {
    if (!ownImport || !key) return;
    return onStoredPostImport(key, () =>
      setStoredVersion((version) => version + 1),
    );
  }, [key, ownImport]);

  useEffect(() => {
    if (importStatus !== "working" && sendStatus !== "working") return;
    const interval = window.setInterval(
      () => setDots((value) => (value % 3) + 1),
      350,
    );
    return () => window.clearInterval(interval);
  }, [importStatus, sendStatus]);

  const checkImport = useCallback(async () => {
    const checkedWorkflowId = workflowIdRef.current;
    if (!checkedWorkflowId || checkingRef.current) return false;
    const checkedKey = keyRef.current;
    const isCurrent = () =>
      mountedRef.current &&
      keyRef.current === checkedKey &&
      workflowIdRef.current === checkedWorkflowId;
    checkingRef.current = true;
    try {
      const result = await readPostImportOnce(checkedWorkflowId);
      if (!isCurrent()) return false;
      if (result.status !== "ACTIVE") {
        if (result.ready) {
          await latest.current.onImported?.(
            importedValue(latest.current.mode, result.drafts),
            checkedWorkflowId,
          );
          if (!isCurrent()) return false;
          publishPollTerminal(
            checkedKey,
            pollInstanceId.current,
            checkedWorkflowId,
            "COMPLETED",
          );
          clearWorkflow("COMPLETED");
          setImportStatus("done");
          setError("");
          return true;
        }
        publishPollTerminal(
          checkedKey,
          pollInstanceId.current,
          checkedWorkflowId,
          result.status,
        );
        clearWorkflow(result.status);
        setImportStatus("idle");
        setError(
          result.status === "CANCELLED"
            ? ""
            : (readError ?? "The bot post import did not complete."),
        );
        return true;
      }
      setImportStatus("waiting");
      return false;
    } catch (caught) {
      if (!isCurrent()) return false;
      if (
        axios.isAxiosError(caught) &&
        caught.response?.status === 404 &&
        // The latest post of the same context may have been asked for by another owner.
        !ownImport &&
        importContext?.trim() &&
        recoveryAttemptedWorkflowRef.current !== checkedWorkflowId
      ) {
        recoveryAttemptedWorkflowRef.current = checkedWorkflowId;
        try {
          const recovered =
            await telegramSystemBotApi.recoverRecentPostImport(
              importContext.trim(),
            );
          if (!isCurrent()) return false;
          if (recovered?.ready) {
            await latest.current.onImported?.(
              importedValue(latest.current.mode, recovered.drafts),
              checkedWorkflowId,
            );
            if (!isCurrent()) return false;
            publishPollTerminal(
              checkedKey,
              pollInstanceId.current,
              checkedWorkflowId,
              "COMPLETED",
            );
            clearWorkflow("COMPLETED");
            setImportStatus("done");
            setError("");
            return true;
          }
        } catch {
          // Keep the active import visible so a later poll can retry recovery.
        }
      }
      setImportStatus("waiting");
      setError(readError ?? "Could not load the post from the system bot.");
      return false;
    } finally {
      checkingRef.current = false;
    }
  }, [clearWorkflow, importContext, ownImport, readError]);

  useEffect(() => {
    if (!enabled || !workflowId || importStatus === "done") return;
    if (!key) return;
    const lease = subscribeToPollLease(key, pollInstanceId.current, {
      wake: () => setLeaseVersion((version) => version + 1),
      terminal: (finishedWorkflowId, status) => {
        if (workflowIdRef.current !== finishedWorkflowId) return;
        clearWorkflow(status);
        setImportStatus(status === "COMPLETED" ? "done" : "idle");
      },
    });
    if (!lease.ownsLease) return lease.release;
    let disposed = false;
    let timeout: number | undefined;
    let hiddenAt = document.visibilityState === "hidden" ? Date.now() : 0;
    const clearTimer = () => {
      if (timeout !== undefined) window.clearTimeout(timeout);
      timeout = undefined;
    };
    const schedule = (delay: number) => {
      clearTimer();
      if (
        disposed ||
        document.visibilityState === "hidden" ||
        Date.now() >= pollDeadlineRef.current
      )
        return;
      timeout = window.setTimeout(async () => {
        timeout = undefined;
        const terminal = await checkImport();
        if (!terminal)
          schedule(
            Date.now() - pollStartedAtRef.current < 10_000 ? 1_000 : 3_000,
          );
      }, delay);
    };
    const reconcileVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt ||= Date.now();
        clearTimer();
        return;
      }
      if (hiddenAt) {
        pollDeadlineRef.current += Date.now() - hiddenAt;
        hiddenAt = 0;
      }
      // Telegram often opens beside the page, which then only loses focus: coming back goes on waiting.
      pollDeadlineRef.current = Math.max(
        pollDeadlineRef.current,
        Date.now() + 120_000,
      );
      schedule(0);
    };
    schedule(1_000);
    window.addEventListener("focus", reconcileVisibility);
    document.addEventListener("visibilitychange", reconcileVisibility);
    return () => {
      disposed = true;
      clearTimer();
      lease.release();
      window.removeEventListener("focus", reconcileVisibility);
      document.removeEventListener("visibilitychange", reconcileVisibility);
    };
  }, [
    checkImport,
    clearWorkflow,
    enabled,
    importStatus,
    key,
    leaseVersion,
    workflowId,
  ]);

  useEffect(() => {
    if (sendStatus !== "done") return;
    const timeout = window.setTimeout(() => setSendStatus("idle"), 1_800);
    return () => window.clearTimeout(timeout);
  }, [sendStatus]);

  const startImport = useCallback(async () => {
    if (!workspaceId || importStatus === "working") return false;
    if (ownImport && !key) return false;
    /** False once this start was given up or repeated, so its late answer is not taken for the current one. */
    const isLastStart = nextPostImportStart(
      ownImport && key ? key : pollInstanceId.current,
    );
    /** The owner that asked is not shown by this window any more; the answer must not reach the one that is. */
    const ownerLeft = () =>
      ownImport && (keyRef.current !== key || !mountedRef.current);
    const replaceKnownImport = Boolean(workflowIdRef.current);
    if (replaceKnownImport) {
      const confirmed = await confirmImportReplacement();
      if (!confirmed) return false;
    }
    setError("");
    setNotListening(false);
    setDots(1);
    setTerminalStatus(null);
    setImportStatus("working");
    try {
      const payload = {
        mode,
        ...(importContext?.trim() ? { context: importContext.trim() } : {}),
      };
      let started;
      if (replaceKnownImport) {
        started = await telegramSystemBotApi.startPostImport({
          ...payload,
          replaceActive: true,
        });
      } else {
        try {
          started = await telegramSystemBotApi.startPostImport(payload);
        } catch (caught) {
          const active =
            axios.isAxiosError(caught) &&
            caught.response?.data?.code ===
              TELEGRAM_SYSTEM_BOT_IMPORT_ACTIVE_ERROR_CODE;
          if (!active) throw caught;
          if (!isLastStart() || ownerLeft()) return false;
          setImportStatus("idle");
          if (!(await confirmImportReplacement())) {
            setError(
              activeError ??
                "Finish or cancel the current bot post import first.",
            );
            return false;
          }
          if (!isLastStart() || ownerLeft()) return false;
          setImportStatus("working");
          started = await telegramSystemBotApi.startPostImport({
            ...payload,
            replaceActive: true,
          });
        }
      }
      if (!started.workflowId)
        throw new Error("Import workflow was not prepared");
      if (!isLastStart()) {
        void telegramSystemBotApi
          .cancelPostImport(started.workflowId)
          .catch(() => undefined);
        return false;
      }
      if (ownerLeft() && key && recoveryOwner) {
        window.localStorage.setItem(`${key}:owner`, recoveryOwner);
        window.localStorage.setItem(key, started.workflowId);
        announceStoredPostImport(key);
        return false;
      }
      recoveryAttemptedWorkflowRef.current = "";
      pollStartedAtRef.current = Date.now();
      pollDeadlineRef.current = Date.now() + 120_000;
      workflowIdRef.current = started.workflowId;
      if (keyRef.current && recoveryOwner)
        window.localStorage.setItem(`${keyRef.current}:owner`, recoveryOwner);
      if (keyRef.current)
        window.localStorage.setItem(keyRef.current, started.workflowId);
      setWorkflowId(started.workflowId);
      setImportStatus("waiting");
      const username = botUsername?.trim().replace(/^@+/, "");
      if (username && openBotOnStart)
        window.open(
          `https://t.me/${encodeURIComponent(username)}`,
          "_blank",
          "noopener,noreferrer",
        );
      return true;
    } catch (caught) {
      if (!isLastStart() || ownerLeft()) return false;
      setImportStatus("idle");
      setNotListening(
        axios.isAxiosError(caught) &&
          caught.response?.data?.code ===
            TELEGRAM_SYSTEM_BOT_NOT_LISTENING_ERROR_CODE,
      );
      setError(startError ?? "Could not start the bot post import.");
      return false;
    }
  }, [
    activeError,
    botUsername,
    confirmImportReplacement,
    importStatus,
    importContext,
    key,
    mode,
    openBotOnStart,
    ownImport,
    recoveryOwner,
    startError,
    workspaceId,
  ]);

  const cancelImport = useCallback(async () => {
    const current = workflowIdRef.current;
    if (!current) {
      setImportStatus("idle");
      setSendStatus("idle");
      setError("");
      return;
    }
    setImportStatus("working");
    setError("");
    try {
      await telegramSystemBotApi.cancelPostImport(current);
      if (workflowIdRef.current !== current) return;
      publishPollTerminal(
        keyRef.current,
        pollInstanceId.current,
        current,
        "CANCELLED",
      );
      clearWorkflow("CANCELLED");
      setImportStatus("idle");
    } catch (caught) {
      if (axios.isAxiosError(caught) && caught.response?.status === 404) {
        publishPollTerminal(
          keyRef.current,
          pollInstanceId.current,
          current,
          "CANCELLED",
        );
        clearWorkflow("CANCELLED");
        setImportStatus("idle");
        return;
      }
      if (workflowIdRef.current === current) {
        if (keyRef.current)
          window.localStorage.setItem(keyRef.current, current);
        setWorkflowId(current);
        setImportStatus("waiting");
      }
      setError(cancelError ?? "Could not cancel the bot post import.");
    }
  }, [cancelError, clearWorkflow]);

  /** The user took another post: whatever this import still brings is ignored, even if the server cannot be told. */
  const dropImport = useCallback(() => {
    const ownKey = ownImport ? keyRef.current : undefined;
    nextPostImportStart(ownKey || pollInstanceId.current);
    const current = workflowIdRef.current;
    // Another tab or a closed window may have stored an import of this owner that this window has not taken yet.
    const stored = ownKey && window.localStorage.getItem(ownKey);
    if (ownKey && stored && stored !== current) {
      window.localStorage.removeItem(ownKey);
      window.localStorage.removeItem(`${ownKey}:owner`);
      void telegramSystemBotApi.cancelPostImport(stored).catch(() => undefined);
    }
    if (current) {
      publishPollTerminal(
        keyRef.current,
        pollInstanceId.current,
        current,
        "CANCELLED",
      );
      clearWorkflow("CANCELLED");
      void telegramSystemBotApi.cancelPostImport(current).catch(() => undefined);
    }
    setImportStatus("idle");
    setError("");
  }, [clearWorkflow, ownImport]);

  const send = useCallback(
    async (draftOverride?: TelegramSystemBotPostDraft) => {
      const draft = draftOverride ?? latest.current.previewDraft;
      if (!draft || sendStatus === "working") return;
      setError("");
      setDots(1);
      setSendStatus("working");
      try {
        await telegramSystemBotApi.sendPostPreview(draft);
        await latest.current.onPreviewSent?.();
        setSendStatus("done");
      } catch {
        setSendStatus("idle");
        setError(previewError ?? "Could not send the post to the bot.");
      }
    },
    [previewError, sendStatus],
  );

  const reset = useCallback(async () => {
    await cancelImport();
    setTerminalStatus(null);
    setSendStatus("idle");
  }, [cancelImport]);

  return {
    workflowId,
    importStatus,
    terminalStatus,
    sendStatus,
    error,
    /** The last start was refused because this server does not hear the bot. */
    notListening,
    dots,
    startImport,
    checkImport,
    cancelImport,
    dropImport,
    send,
    reset,
  };
}
