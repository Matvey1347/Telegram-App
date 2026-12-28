"use client";

import { useCallback, useRef, useState } from "react";
import { apiErrorMessage, withQuietApiFeedback } from "@/lib/api";
import { uiCopy } from "@/lib/ui-i18n";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";

export type ModalActionState = "idle" | "pending" | "success" | "error";

export type ModalActionResult<T> =
  | { status: "success"; value: T }
  | { status: "error"; error: unknown }
  | { status: "busy" };

export class ModalActionBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModalActionBusyError";
  }
}

type ModalActionOptions<T> = {
  successMessage?: string | ((value: T) => string);
  /** Overrides the server message in the error alert; an empty one shows no alert, for a window that says it itself. */
  errorMessage?: string | ((error: unknown) => string);
  /** Rethrow the failure after the alert, for callers that keep their own inline error state. */
  rethrow?: boolean;
};

function errorText(error: unknown) {
  if (error instanceof Error && error.message && !("isAxiosError" in error)) {
    return error.message;
  }
  return apiErrorMessage(error);
}

/**
 * One create/save/delete action inside a modal or form: `pending` drives the
 * modal body loader and the footer, success shows one compact alert, failure
 * shows one error alert and leaves the modal and its data untouched.
 * Never starts a loading toast. Closing the modal is the caller's job on success.
 */
export function useModalAction() {
  const { pushToast } = useAppToast();
  const locale = useOptionalI18n()?.locale;
  const [state, setState] = useState<ModalActionState>("idle");
  const inFlight = useRef(false);

  const run = useCallback(
    async <T>(
      action: () => Promise<T>,
      options: ModalActionOptions<T> = {},
    ): Promise<ModalActionResult<T>> => {
      if (inFlight.current) {
        if (options.rethrow) throw new ModalActionBusyError(uiCopy(locale).actionBusy);
        return { status: "busy" };
      }
      inFlight.current = true;
      setState("pending");
      try {
        const value = await withQuietApiFeedback(action);
        setState("success");
        const message =
          typeof options.successMessage === "function"
            ? options.successMessage(value)
            : options.successMessage;
        if (message) pushToast(message, "success");
        return { status: "success", value };
      } catch (error) {
        setState("error");
        const message =
          typeof options.errorMessage === "function"
            ? options.errorMessage(error)
            : (options.errorMessage ?? errorText(error));
        if (message) pushToast(message, "error");
        if (options.rethrow) throw error;
        return { status: "error", error };
      } finally {
        inFlight.current = false;
        setState((current) => current === "pending" ? "idle" : current);
      }
    },
    [locale, pushToast],
  );

  const reset = useCallback(() => setState("idle"), []);
  return { state, pending: state === "pending", run, reset };
}
