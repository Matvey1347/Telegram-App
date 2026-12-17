"use client";

import { useEffect, useRef } from "react";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";

// A caller that reports its own outcome resolves with `false` or a
// useModalAction result ({ status }); it already showed its own alert.
function isFailedOutcome(outcome: unknown) {
  if (outcome === false) return true;
  return typeof (outcome as { status?: unknown } | null | undefined)?.status === "string";
}

/**
 * One-click delete (R268). There is no "are you sure" dialog any more: when
 * `open` turns true the delete runs immediately, then `onClose` resets the
 * caller's state. A success alert is shown for async deletes; failures are
 * announced by the API layer (or by `error` for callers that mutate without
 * awaiting). Kept under the old name so every caller keeps one seam; the
 * `entityName`/`label`/`description` props are accepted but no longer shown.
 */
export function ConfirmDeleteModal({
  open,
  onClose,
  onConfirm,
  error,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<unknown>;
  entityName?: string;
  label?: string;
  description?: string;
  autoCloseOnConfirm?: boolean;
  pending?: boolean;
  error?: string;
}) {
  const t = useOptionalI18n()?.t;
  const toast = useAppToast();
  const started = useRef(false);
  const latest = useRef({ onConfirm, onClose, toast, deleted: t?.("common.deleted") });
  latest.current = { onConfirm, onClose, toast, deleted: t?.("common.deleted") };

  useEffect(() => {
    if (!open) {
      started.current = false;
      return;
    }
    if (started.current) return;
    started.current = true;
    void (async () => {
      const { onConfirm: run, onClose: close, toast: push, deleted } = latest.current;
      try {
        const result = run();
        close();
        if (result && typeof (result as Promise<unknown>).then === "function") {
          const outcome = await result;
          // Callers that handle their own failure resolve with `false` or a
          // `{ status: "error" | "busy" }` result (runPlannerMutation, useModalAction).
          if (!isFailedOutcome(outcome)) push.pushToast(deleted ?? "Deleted", "success");
        }
      } catch {
        // The API layer already announced the failure.
      }
    })();
  }, [open]);

  useEffect(() => {
    if (error) latest.current.toast.pushToast(error, "error");
  }, [error]);

  return null;
}
