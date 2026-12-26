"use client";

import { Archive, ChevronLeft, ChevronRight, Search, SlidersHorizontal, SquarePen, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/v2/modal";
import { useCrmSalesCopy } from "../crm-sales-copy";
import styles from "../crm-inbox.module.css";

/** Every button of the head is as tall as "Saved messages"; a phone keeps the 44 px touch area. */
const headButton = "!h-11 !min-h-0 !rounded-lg lg:!h-8";
export const crmHeadIconButton = `${headButton} !w-11 !min-w-0 !p-0 lg:!w-8`;

/**
 * v2 head of the chat list, as in Telegram: "Edit", saved messages and the filter
 * stay; the search field and the Archive row slide away while the list scrolls down.
 */
export function CrmInboxHeaderV2({ selecting, onToggleSelect, saved, search, onSearch, collapsed, archived, archivedCount, onArchived,
  unread, unreadCount, onUnread, tagName, onClearTag, tagFilter }: {
  selecting: boolean;
  onToggleSelect: () => void;
  saved: ReactNode;
  search: string;
  onSearch: (value: string) => void;
  collapsed: boolean;
  archived: boolean;
  archivedCount?: number;
  onArchived: () => void;
  unread: boolean;
  unreadCount?: number;
  onUnread: () => void;
  tagName?: string;
  onClearTag: () => void;
  tagFilter: ReactNode;
}) {
  const t = useCrmSalesCopy();
  const [open, setOpen] = useState(false);
  const active = [
    ...(unread ? [{ key: "unread", label: t("crmInbox.filter.unread"), clear: onUnread }] : []),
    ...(tagName ? [{ key: "tag", label: tagName, clear: onClearTag }] : []),
  ];
  return <div className={styles.v2Top}>
    <div className={styles.v2Head}>
      <button type="button" className={`nx-btn ${headButton} !px-3 !py-0 !text-sm`} onClick={onToggleSelect}>
        {!selecting && <SquarePen size={16} aria-hidden />}
        {t(selecting ? "crmInbox.select.done" : "crmInbox.select.editShort")}
      </button>
      <span className="flex-1" />
      {saved}
      <button type="button" className={`nx-btn ${crmHeadIconButton}`} data-variant="secondary" aria-label={t("crmInbox.filter")} title={t("crmInbox.filter")}
        aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <SlidersHorizontal size={16} aria-hidden />
      </button>
    </div>
    {active.length > 0 && <div className={`nx-chips ${styles.v2Chips}`}>
      {active.map((filter) => <button key={filter.key} type="button" aria-label={t("crmClients.filters.remove", { name: filter.label })} onClick={filter.clear}>
        {filter.label}<X size={16} aria-hidden />
      </button>)}
    </div>}
    <div className={styles.v2Collapsible} data-collapsed={collapsed} aria-hidden={collapsed}>
      <div>
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-3 text-neutral-500" />
          <Input className="pl-9 max-lg:!text-base" type="search" aria-label={t("crmInbox.search")} placeholder={t("crmInbox.search")}
            maxLength={100} value={search} onChange={(event) => onSearch(event.target.value)} />
        </div>
        <button type="button" className={styles.archiveRow} aria-expanded={archived} onClick={onArchived}>
          {archived ? <ChevronLeft size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
          {t(archived ? "crmInbox.archive.back" : "crmInbox.archive.open")}
          {!archived && archivedCount !== undefined && <span className="text-xs tabular-nums text-neutral-400">{archivedCount}</span>}
          {!archived && <ChevronRight size={15} aria-hidden />}
        </button>
      </div>
    </div>
    <Modal open={open} onClose={() => setOpen(false)} title={t("crmInbox.filter")} closeLabel={t("common.done")}>
      <div className="flex flex-col gap-3 pt-1">
        <div className="nx-chips">
          <button type="button" aria-pressed={unread} onClick={onUnread}>
            {unreadCount === undefined ? t("crmInbox.filter.unread") : `${t("crmInbox.filter.unread")} · ${unreadCount}`}
          </button>
        </div>
        {tagFilter}
      </div>
    </Modal>
  </div>;
}
