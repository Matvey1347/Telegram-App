"use client";

import type { OperationsNotificationItem } from "@telegram-system/shared";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useOptionalI18n } from "@/providers/i18n-provider";
import Link from "@/components/navigation/link";
import { Bell, Settings, X } from "lucide-react";
import { type CSSProperties, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/primitives";
import { NotificationList, type NotificationPanelState } from "./notification-list";
import { notificationCopy } from "./v2/notification-copy";

export type NotificationPanelProps = {
  russian?: boolean;
  open: boolean;
  onClose: () => void;
  unread: number;
  state: NotificationPanelState;
  busy: boolean;
  onMarkAll: () => void;
  onMarkVisible: () => void;
  onOpenNotification: (notification: OperationsNotificationItem) => void;
  onRetry: () => void;
  onLoadMore: () => void;
  anchorStyle?: CSSProperties;
  actionError?: string | null;
};

export function NotificationPanel({
  russian,
  open,
  onClose,
  unread,
  state,
  busy,
  onMarkAll,
  onMarkVisible,
  onOpenNotification,
  onRetry,
  onLoadMore,
  anchorStyle,
  actionError,
}: NotificationPanelProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const copy = notificationCopy(russian);
  const i18n = useOptionalI18n();
  const settings = useIsV2() && i18n ? i18n.t("navigation.notifications.settings") : "Настройки уведомлений";

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const selector =
      'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusable = () =>
      Array.from(dialog?.querySelectorAll<HTMLElement>(selector) ?? []);
    const frame = requestAnimationFrame(() => focusable()[0]?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const elements = focusable();
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (!first || !last) return;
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
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [onClose, open]);

  if (!open || typeof document === "undefined") return null;
  const visibleUnread = state.items.filter((item) => !item.readAt).length;
  return createPortal(
    <>
      <button
        type="button"
        className="fixed inset-0 z-40 cursor-default bg-black/60 lg:bg-black/30"
        onClick={onClose}
        aria-label={copy.close}
      />
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={anchorStyle}
        className="fixed inset-x-3 bottom-3 top-16 z-50 flex flex-col overflow-hidden rounded-xl border border-neutral-700 bg-neutral-950 shadow-2xl lg:inset-x-auto lg:bottom-auto lg:h-[min(720px,calc(100dvh-5rem))] lg:w-[390px]"
      >
        <header className="border-b border-neutral-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Bell size={17} className="text-neutral-400" aria-hidden="true" />
            <h2
              id={titleId}
              className="min-w-0 flex-1 text-base font-semibold text-white"
            >
              {copy.title}
            </h2>
            <span className="text-xs text-neutral-400">{copy.unreadCount(unread)}</span>
            <Link href="/settings/notifications" onClick={onClose} aria-label={settings} title={settings}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-white">
              <Settings size={16} aria-hidden />
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-white"
              aria-label={copy.close}
            >
              <X size={17} />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              className="!px-2.5 !py-1.5 text-xs"
              disabled={busy || unread === 0}
              onClick={onMarkAll}
            >
              {copy.readAll}
            </Button>
            <button
              type="button"
              disabled={busy || visibleUnread === 0}
              onClick={onMarkVisible}
              className="ml-auto text-xs text-neutral-400 hover:text-white disabled:opacity-40"
            >
              {copy.readVisible}
            </button>
          </div>
          {actionError ? (
            <p role="alert" className="mt-2 text-xs text-rose-300">
              {actionError}
            </p>
          ) : null}
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <NotificationList
            russian={russian}
            state={state}
            onOpenNotification={onOpenNotification}
            onRetry={onRetry}
            onLoadMore={onLoadMore}
          />
        </div>
      </section>
    </>,
    document.body,
  );
}
