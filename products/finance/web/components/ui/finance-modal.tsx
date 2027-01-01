"use client";

import { LoaderCircle, X } from "lucide-react";
import {
  type PropsWithChildren,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from "react";
import { createPortal } from "react-dom";

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = "md",
  allowOverflow = false,
  loading = false,
  closeLabel = "Close dialog",
  loadingLabel = "Loading",
}: PropsWithChildren<{
  open: boolean;
  onClose: () => void;
  title: string;
  /** Action row kept outside the scrolling body; disabled while `loading`. */
  footer?: ReactNode;
  size?: "md" | "sm" | "xl";
  allowOverflow?: boolean;
  loading?: boolean;
  closeLabel?: string;
  loadingLabel?: string;
}>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();

  // A save in flight cannot be dismissed half way.
  useEffect(() => {
    onCloseRef.current = loading ? () => undefined : onClose;
  }, [loading, onClose]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const selector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusable = () =>
      Array.from(dialog?.querySelectorAll<HTMLElement>(selector) ?? []).filter(
        (element) =>
          element.getAttribute("aria-hidden") !== "true" &&
          !element.closest("[inert]") &&
          !element.matches(":disabled"),
      );
    const frame = window.requestAnimationFrame(() => {
      if (dialog?.contains(document.activeElement)) return;
      (
        dialog?.querySelector<HTMLElement>("[autofocus]") ??
        focusable()[0] ??
        dialog
      )?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const elements = focusable();
      if (!elements.length) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  if (!open) return null;
  const layer = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(1rem,env(safe-area-inset-top))]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !loading) onClose();
      }}
    >
      <div
        ref={dialogRef}
        data-finance-modal="true"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={loading || undefined}
        tabIndex={-1}
        className={`relative flex max-h-full w-full flex-col rounded-lg border border-neutral-700 bg-neutral-900 shadow-2xl sm:max-h-[84vh] ${allowOverflow ? "overflow-visible" : "overflow-hidden"} ${size === "sm" ? "max-w-[560px]" : size === "xl" ? "max-w-[1280px]" : "max-w-[660px]"}`}
      >
        <div className="mb-1 flex items-center justify-between p-4 pb-3 sm:p-5 sm:pb-3">
          <h3 id={titleId} className="text-lg font-semibold sm:text-xl">
            {title}
          </h3>
          <button
            type="button"
            aria-label={closeLabel}
            onClick={onClose}
            disabled={loading}
            className="cursor-pointer rounded-lg border border-neutral-700 p-2 hover:bg-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>
        {/* The loader belongs to this non-scrolling wrapper: it stays centered
            on the visible body and never covers the header. */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            inert={loading}
            className={`min-h-0 flex-1 px-4 pb-4 sm:px-5 sm:pb-5 ${allowOverflow ? "overflow-visible" : "overflow-y-auto"}`}
          >
            {children}
          </div>
          {loading ? (
            <div
              role="status"
              aria-label={loadingLabel}
              data-modal-loader="true"
              className="absolute inset-0 z-10 flex items-center justify-center bg-neutral-900/70"
            >
              <LoaderCircle size={28} className="animate-spin text-blue-300" />
            </div>
          ) : null}
        </div>
        {footer ? (
          <footer className="shrink-0 border-t border-neutral-800 bg-neutral-900 px-4 py-3 sm:px-5 sm:py-4">
            <fieldset disabled={loading} className="m-0 min-w-0 border-0 p-0">
              {footer}
            </fieldset>
          </footer>
        ) : null}
      </div>
    </div>
  );
  // An animated or scrolling page traps fixed children under the shell's header
  // and tab bar, so a shell may offer a host above them.
  const host = document.querySelector("[data-finance-modal-host]");
  return host ? createPortal(layer, host) : layer;
}
