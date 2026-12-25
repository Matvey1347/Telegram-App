"use client";

import type { ReactNode } from "react";
import type { CrmBoardStatus } from "@telegram-system/shared";
import { CrmFiltersV2 } from "./crm-filters-v2";
import { useUiText } from "@/i18n/ui-text";

export function CrmInboxFiltersV2({ statuses, status, unread, unreadCount, archived, archivedCount, tagName, tagFilter, onStatus, onUnread, onArchived, onClearTag }: {
  statuses: Array<{ key?: CrmBoardStatus; label: string; count?: number }>;
  status?: CrmBoardStatus;
  unread: boolean;
  unreadCount?: number;
  archived: boolean;
  archivedCount?: number;
  tagName?: string;
  tagFilter: ReactNode;
  onStatus: (status?: CrmBoardStatus) => void;
  onUnread: () => void;
  onArchived: () => void;
  onClearTag: () => void;
}) {
  const tx = useUiText();
  const withCount = (label: string, count?: number) => count === undefined ? label : `${label} · ${count}`;
  const selected = statuses.find(({ key }) => key && key === status);
  return <CrmFiltersV2 label={tx("Chat filters")} active={[
    ...(selected ? [{ key: "status", label: selected.label, clear: () => onStatus(undefined) }] : []),
    ...(unread ? [{ key: "unread", label: tx("Unread"), clear: onUnread }] : []),
    ...(archived ? [{ key: "archived", label: tx("Archive"), clear: onArchived }] : []),
    ...(tagName ? [{ key: "tag", label: tagName, clear: onClearTag }] : []),
  ]}>
    <div role="group" aria-label={tx("Client statuses")} className="nx-chips">
      {statuses.map(({ key, label, count }) => <button key={key ?? "all"} type="button" aria-pressed={!archived && !unread && status === key} onClick={() => onStatus(key)}>
        {withCount(label, count)}
      </button>)}
      <button type="button" aria-pressed={unread} onClick={onUnread}>{withCount(tx("Unread"), unreadCount)}</button>
      <button type="button" aria-pressed={archived} onClick={onArchived}>{withCount(tx("Archive"), archivedCount)}</button>
    </div>
    {tagFilter}
  </CrmFiltersV2>;
}
