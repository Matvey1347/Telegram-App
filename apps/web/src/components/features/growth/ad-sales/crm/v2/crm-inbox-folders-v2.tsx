"use client";

import { Folder, Inbox, Star, type LucideIcon } from "lucide-react";
import { crmStatusColumns } from "../crm-status-presentation";
import styles from "../crm-inbox.module.css";
import { useUiText } from "@/i18n/ui-text";

export type CrmInboxFolder = { key: string; label: string; count?: number; Icon: LucideIcon; iconClass?: string };

/** Persisted sentinel for the All folder, retained for saved inbox views. */
export const CRM_UNSORTED_STATUS = "UNCLASSIFIED";

/**
 * Folders of the chat list are client statuses. The set comes from the server's
 * counts, so a status added there shows up without a change here. «Заливы» waits
 * for them: an API that does not count it refuses it as a filter.
 */
export function crmInboxFolders(allLabel: string, counts?: Record<string, number>, total?: number): CrmInboxFolder[] {
  const known = crmStatusColumns.filter(({ key }) => key !== CRM_UNSORTED_STATUS && (counts ? key in counts : key !== "LEADS"));
  const extra = Object.keys(counts ?? {}).filter((key) =>
    key !== CRM_UNSORTED_STATUS &&
    (key !== "VIP" || (counts?.VIP ?? 0) > 0) &&
    !crmStatusColumns.some((column) => column.key === key),
  );
  return [
    { key: CRM_UNSORTED_STATUS, label: allLabel, Icon: Inbox },
    ...known.map(({ key, label, Icon, iconClass }) => ({ key, label, Icon, iconClass })),
    // An older API still keeps these chats in a separate VIP folder.
    ...extra.map((key) => ({ key, label: key, Icon: key === "VIP" ? Star : Folder })),
  ].map((folder) => ({ ...folder, count: folder.key === CRM_UNSORTED_STATUS ? total ?? counts?.[folder.key] : counts?.[folder.key] }));
}

/** v2: a narrow column beside the list on a wide screen, one scrolling row above it on a phone. */
export function CrmInboxFoldersV2({ label, folders, active, onSelect }: {
  label: string;
  folders: CrmInboxFolder[];
  active?: string;
  onSelect: (key: string) => void;
}) {
  const tx = useUiText();
  return <nav aria-label={label} className={styles.folders}>
    {folders.map(({ key, label: source, count, Icon, iconClass }) => {
      const name = tx(source);
      return (
      <button key={key} type="button" title={name} aria-pressed={active === key} onClick={() => onSelect(key)}>
        <Icon size={20} aria-hidden className={iconClass} />
        <span className={styles.folderLabel}>{name}</span>
        {count !== undefined && <span className={styles.folderCount}>{count}</span>}
      </button>
      );
    })}
  </nav>;
}
