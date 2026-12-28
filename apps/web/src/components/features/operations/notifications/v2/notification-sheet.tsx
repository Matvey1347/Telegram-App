"use client";

import { ChevronRight, Settings } from "lucide-react";
import Link from "@/components/navigation/link";
import { Modal } from "@/components/ui/v2/modal";
import { useI18n } from "@/providers/i18n-provider";
import { NotificationList } from "../notification-list";
import type { NotificationPanelProps } from "../notification-panel";

/** The bell window of the new design on phones; on desktop the bell keeps the side panel. */
export function NotificationSheet({ russian, open, onClose, unread, state, busy, onMarkAll, onOpenNotification, onRetry, onLoadMore, actionError }: NotificationPanelProps) {
  const { t } = useI18n();
  return (
    <Modal open={open} onClose={onClose} stableHeight title={t("navigation.notifications")} closeLabel={t("navigation.notifications.close")}
      headerAction={<button type="button" className="ml-auto text-right" disabled={busy || unread === 0} onClick={onMarkAll}>{t("navigation.notifications.readAll")}</button>}>
      {actionError ? <p role="alert" className="mb-2 text-sm text-rose-300">{actionError}</p> : null}
      <div className="-mx-4">
        <NotificationList state={state} russian={russian} emptyText={t("navigation.notifications.empty")}
          onOpenNotification={onOpenNotification} onRetry={onRetry} onLoadMore={onLoadMore} />
      </div>
      <Link href="/settings/notifications" onClick={onClose}
        className="mt-2 flex min-h-12 items-center gap-3 rounded-xl text-[15px] text-neutral-100">
        <Settings size={20} strokeWidth={1.8} aria-hidden="true" className="text-neutral-400" />
        <span className="flex-1">{t("navigation.notifications.settings")}</span>
        <ChevronRight size={18} aria-hidden="true" className="text-neutral-500" />
      </Link>
    </Modal>
  );
}
