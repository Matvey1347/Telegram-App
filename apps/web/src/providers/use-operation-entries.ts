"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { uiCopy } from "@/lib/ui-i18n";
import type { OperationEntry } from "@/providers/operation-toast-items";

export type OperationPhase = "loading" | "success" | "error" | "info";

export type OperationTransitionInput = {
  title?: string;
  message?: string;
  icon?: { emoji?: string | null; imageUrl?: string | null };
  current?: number;
  total?: number;
  clearProgress?: boolean;
  details?: string;
  progressSummary?: { successful: number; failed: number };
  cancelable?: boolean;
  code?: string;
  correlationId?: string;
};

export const SUCCESS_DISMISS_MS = 3200;
export const ERROR_DISMISS_MS = 6000;
export const INFO_DISMISS_MS = 4000;

function buildDetails({
  details,
  code,
  correlationId,
  locale,
}: {
  details?: string;
  code?: string;
  correlationId?: string;
  locale: string;
}) {
  const ui = uiCopy(locale);
  const parts = [
    details?.trim(),
    code ? `${ui.errorCode}: ${code}` : undefined,
    correlationId ? `${ui.correlationId}: ${correlationId}` : undefined,
  ].filter(Boolean);
  return parts.join("\n");
}

function normalizeProgress(current?: number, total?: number) {
  if (
    typeof current !== "number" ||
    typeof total !== "number" ||
    !Number.isFinite(current) ||
    !Number.isFinite(total) ||
    total <= 0
  ) {
    return undefined;
  }
  return { current, total };
}

const PHASE_DISMISS_MS: Partial<Record<OperationPhase, number>> = {
  success: SUCCESS_DISMISS_MS,
  error: ERROR_DISMISS_MS,
  info: INFO_DISMISS_MS,
};

/** Operation entries with phase transitions and auto-dismiss timers. */
export function useOperationEntries(locale: string) {
  const [entries, setEntries] = useState<OperationEntry[]>([]);
  const entriesRef = useRef<Map<string, OperationEntry>>(new Map());
  const dismissTimersRef = useRef<Map<string, number>>(new Map());

  const clearDismissTimer = useCallback((id: string) => {
    const timer = dismissTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      dismissTimersRef.current.delete(id);
    }
  }, []);

  const upsertEntry = useCallback(
    (id: string, updater: (existing?: OperationEntry) => OperationEntry) => {
      setEntries((current) => {
        const existing = current.find((entry) => entry.id === id);
        const nextEntry = updater(existing);
        const next = current.filter((entry) => entry.id !== id);
        next.push(nextEntry);
        entriesRef.current.set(id, nextEntry);
        return next;
      });
    },
    [],
  );

  const dismissOperation = useCallback(
    (id: string) => {
      clearDismissTimer(id);
      setEntries((current) => {
        const next = current.filter((entry) => entry.id !== id);
        entriesRef.current.delete(id);
        return next;
      });
    },
    [clearDismissTimer],
  );

  const scheduleDismiss = useCallback(
    (id: string, delayMs: number) => {
      clearDismissTimer(id);
      const timer = window.setTimeout(() => dismissOperation(id), delayMs);
      dismissTimersRef.current.set(id, timer);
    },
    [clearDismissTimer, dismissOperation],
  );

  const transitionOperation = useCallback(
    (id: string, phase: OperationPhase, input: OperationTransitionInput) => {
      clearDismissTimer(id);
      const rawMessage =
        input.message ?? entriesRef.current.get(id)?.message ?? uiCopy(locale).working;
      upsertEntry(id, (existing) => ({
        id,
        createdAt: existing?.createdAt ?? Date.now(),
        title: input.title ?? existing?.title,
        message: rawMessage,
        tone: phase,
        iconEmoji: input.icon?.emoji ?? existing?.iconEmoji,
        iconUrl: input.icon?.imageUrl ?? existing?.iconUrl,
        progress: input.clearProgress
          ? undefined
          : (normalizeProgress(input.current, input.total) ??
            existing?.progress),
        progressSummary: input.progressSummary ?? existing?.progressSummary,
        cancelable: input.cancelable ?? existing?.cancelable,
        details:
          buildDetails({
            details: locale === "ru" ? undefined : input.details,
            code: input.code,
            correlationId: input.correlationId,
            locale,
          }) || existing?.details,
      }));
      const dismissMs = PHASE_DISMISS_MS[phase];
      if (dismissMs !== undefined) scheduleDismiss(id, dismissMs);
    },
    [clearDismissTimer, locale, scheduleDismiss, upsertEntry],
  );

  const clearPending = useCallback(() => {
    dismissTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    dismissTimersRef.current.clear();
    entriesRef.current.clear();
  }, []);

  useEffect(() => clearPending, [clearPending]);

  return {
    entries,
    entriesRef,
    clearPending,
    upsertEntry,
    scheduleDismiss,
    dismissOperation,
    transitionOperation,
  };
}
