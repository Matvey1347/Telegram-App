"use client";

import type { ReactNode } from "react";
import type { CrmBoardStatus } from "@telegram-system/shared";
import { CrmFiltersV2 } from "./crm-filters-v2";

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
  const withCount = (label: string, count?: number) => count === undefined ? label : `${label} · ${count}`;
  const selected = statuses.find(({ key }) => key && key === status);
  return <CrmFiltersV2 label="Фильтры чатов" active={[
    ...(selected ? [{ key: "status", label: selected.label, clear: () => onStatus(undefined) }] : []),
    ...(unread ? [{ key: "unread", label: "Непрочитанные", clear: onUnread }] : []),
    ...(archived ? [{ key: "archived", label: "Архив", clear: onArchived }] : []),
    ...(tagName ? [{ key: "tag", label: tagName, clear: onClearTag }] : []),
  ]}>
    <div role="group" aria-label="Статусы клиентов" className="nx-chips">
      {statuses.map(({ key, label, count }) => <button key={key ?? "all"} type="button" aria-pressed={!archived && !unread && status === key} onClick={() => onStatus(key)}>
        {withCount(label, count)}
      </button>)}
      <button type="button" aria-pressed={unread} onClick={onUnread}>{withCount("Непрочитанные", unreadCount)}</button>
      <button type="button" aria-pressed={archived} onClick={onArchived}>{withCount("Архив", archivedCount)}</button>
    </div>
    {tagFilter}
  </CrmFiltersV2>;
}
