"use client";

import { LoaderCircle, X } from "lucide-react";
import { createPortal } from "react-dom";
import { FieldLabelScope } from "./field-frame";
import { SheetHandle } from "./sheet-handle";
import { OverlayPortalContext } from "./overlay-portal-context";
import { overlayPortalHost } from "./overlay-portal-host";
import { acquireBodyScrollLock } from "@/lib/body-scroll-lock";
import {
  type PropsWithChildren,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
} from "react";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { featureModalIconForTitle } from "./feature-modal-icons";
import { useModalViewportHeight } from "./use-modal-viewport-height";

const subscribeToClientRuntime = () => () => undefined;

export function Modal({
  open,
  onClose,
  title,
  titleIcon,
  headerAction,
  leadingHeaderAction,
  children,
  footer,
  size = "md",
  allowOverflow = false,
  stableHeight = false,
  compactTitle = false,
  centered = false,
  loading = false,
  allowCloseWhileLoading = false,
  closeDisabled = false,
  readOnlyReason,
  closeLabel,
}: PropsWithChildren<{
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** `null` leaves the icon out: the title already starts with a picture of its own. */
  titleIcon?: ReactNode;
  headerAction?: ReactNode;
  leadingHeaderAction?: ReactNode;
  footer?: ReactNode;
  size?: "md" | "sm" | "xs" | "xl" | "2xl";
  allowOverflow?: boolean;
  stableHeight?: boolean;
  compactTitle?: boolean;
  centered?: boolean;
  loading?: boolean;
  allowCloseWhileLoading?: boolean;
  closeDisabled?: boolean;
  readOnlyReason?: string;
  closeLabel?: string;
}>) {
  const i18n = useOptionalI18n();
  const resolvedCloseLabel =
    closeLabel ?? i18n?.t("common.closeDialog") ?? "Close dialog";
  const dialogRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const nativeContainer = useContext(OverlayPortalContext);
  const detectedPortalTarget = useSyncExternalStore<HTMLElement | null>(
    subscribeToClientRuntime,
    overlayPortalHost,
    () => null,
  );
  const portalTarget = nativeContainer ?? detectedPortalTarget;
  const resolvedTitleIcon = titleIcon === undefined ? featureModalIconForTitle(title) : titleIcon;

  // While an action is running the modal cannot be dismissed, so a save in
  // flight is never abandoned half way.
  useEffect(() => {
    onCloseRef.current = closeDisabled || (loading && !allowCloseWhileLoading) ? () => undefined : onClose;
  }, [loading, allowCloseWhileLoading, closeDisabled, onClose]);

  useEffect(() => {
    if (!open) return;
    const unlockScroll = acquireBodyScrollLock();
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
    // Every open window listens to the document, so only the last one, shown above the rest, answers.
    const isTop = () => {
      const windows = document.querySelectorAll('[data-app-modal="true"], dialog[open]');
      return windows.item(windows.length - 1) === dialog;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // A window above may already be gone by now, but it has marked the key as used.
      if (event.defaultPrevented || !isTop()) return;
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
      unlockScroll();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open, portalTarget]);

  useModalViewportHeight(overlayRef, open && Boolean(portalTarget));

  if (!open || !portalTarget) return null;
  return createPortal(
    <FieldLabelScope labelled={false}><div
      ref={overlayRef}
      data-modal-overlay="true"
      data-centered={centered || undefined}
      className="fixed inset-x-0 top-[var(--modal-top,0px)] z-50 flex h-[var(--modal-vh,100dvh)] items-center justify-center bg-black/70 sm:inset-0 sm:h-auto pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-[max(0.5rem,env(safe-area-inset-top))] sm:pb-4 sm:pl-4 sm:pr-4 sm:pt-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closeDisabled && (!loading || allowCloseWhileLoading)) onClose();
      }}
    >
      <div
        ref={dialogRef}
        data-app-modal="true"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={loading || undefined}
        tabIndex={-1}
        className={`relative flex w-full min-w-0 max-w-[calc(100vw-1rem)] flex-col rounded-lg border border-neutral-700 bg-neutral-900 shadow-2xl sm:max-w-[calc(100vw-2rem)] max-h-full sm:max-h-[80dvh] ${stableHeight ? "h-full sm:h-[80dvh]" : ""} ${allowOverflow ? "overflow-visible" : "overflow-hidden"} ${size === "xs" ? "!max-w-[min(400px,calc(100vw-2rem))]" : size === "sm" ? "!max-w-[min(560px,calc(100vw-2rem))]" : size === "xl" ? "!max-w-[min(1280px,calc(100vw-2rem))]" : size === "2xl" ? "!max-w-[min(1540px,calc(100vw-2rem))]" : "!max-w-[min(660px,calc(100vw-2rem))]"}`}
      >
        <div className="mb-1 flex shrink-0 items-center justify-between gap-2 p-3 pb-2 sm:gap-3 sm:p-5 sm:pb-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {leadingHeaderAction ? (
              <fieldset disabled={loading || Boolean(readOnlyReason)} className="contents">
                {leadingHeaderAction}
              </fieldset>
            ) : null}
            {resolvedTitleIcon === null ? null : (
              <span
                data-modal-title-icon="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-blue-800/70 bg-blue-950/40 text-blue-300"
              >
                {resolvedTitleIcon}
              </span>
            )}
            <h3
              id={titleId}
              className={`min-w-0 flex-1 font-semibold leading-snug sm:text-xl ${compactTitle ? "truncate text-xs min-[340px]:text-sm" : "text-base"}`}
            >
              {title}
            </h3>
            {headerAction ? (
              <fieldset disabled={loading || Boolean(readOnlyReason)} className="contents">
                {headerAction}
              </fieldset>
            ) : null}
          </div>
          <button
            type="button"
            aria-label={resolvedCloseLabel}
            onClick={onClose}
            disabled={closeDisabled || (loading && !allowCloseWhileLoading)}
            className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-neutral-700 hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>
        {readOnlyReason ? <p role="alert" className="mx-3 mb-2 rounded border border-amber-700 bg-amber-950/30 p-2 text-sm text-amber-200 sm:mx-5">{readOnlyReason}</p> : null}
        {!centered && <SheetHandle disabled={() => closeDisabled || (loading && !allowCloseWhileLoading)} onDismiss={() => onCloseRef.current()} />}
        {/* The loader belongs to this non-scrolling wrapper, not to the scrolled
            content: it stays centered on the visible body and never covers the
            header or footer. */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            style={{ overflowAnchor: "none" }}
            inert={loading || Boolean(readOnlyReason)}
            className={`min-h-0 min-w-0 flex-1 overscroll-contain px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-5 ${allowOverflow ? "overflow-visible" : "overflow-x-hidden overflow-y-auto"}`}
          >
            {children}
          </div>
          {loading ? (
            <div
              role="status"
              aria-label={i18n?.t("common.processing") ?? "Processing"}
              data-modal-loader="true"
              className="absolute inset-0 z-10 flex items-center justify-center bg-neutral-900/70"
            >
              <LoaderCircle size={28} className="animate-spin text-blue-300" />
            </div>
          ) : null}
        </div>
        {footer ? (
          <footer className="shrink-0 border-t border-neutral-800 bg-neutral-900 px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-4">
            <fieldset disabled={loading || Boolean(readOnlyReason)} className="m-0 min-w-0 border-0 p-0">
              {footer}
            </fieldset>
          </footer>
        ) : null}
      </div>
    </div></FieldLabelScope>,
    portalTarget,
  );
}
