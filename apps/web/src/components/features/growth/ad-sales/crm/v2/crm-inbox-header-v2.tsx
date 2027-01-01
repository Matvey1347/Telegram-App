"use client";

import { Archive, ChevronLeft, ChevronRight, Search, SquarePen, X } from "lucide-react";
import { type ReactNode } from "react";
import { Input } from "@/components/ui/primitives";
import { FilterButton, FilterSurface, useFilterPresentation } from "@/components/ui/filter-presentation";
import { useCrmSalesCopy } from "../crm-sales-copy";
import styles from "../crm-inbox.module.css";

/** Every button of the head is as tall as "Saved messages"; a phone keeps the 44 px touch area. */
const headButton = "!h-11 !min-h-0 !rounded-lg lg:!h-8";
export const crmHeadIconButton = `${headButton} !w-11 !min-w-0 !p-0 lg:!w-8`;

/**
 * v2 head of the chat list, as in Telegram: "Edit", saved messages and the filter
 * stay; search is available in the filter surface.
 */
export function CrmInboxHeaderV2({ selecting, onToggleSelect, saved, search, onSearch,
  unread, unreadCount, onUnread, tagName, onClearTag, tagFilter }: {
  selecting: boolean;
  onToggleSelect: () => void;
  saved: ReactNode;
  search: string;
  onSearch: (value: string) => void;
  unread: boolean;
  unreadCount?: number;
  onUnread: () => void;
  tagName?: string;
  onClearTag: () => void;
  tagFilter: ReactNode;
}) {
  const t = useCrmSalesCopy();
  const filters = useFilterPresentation("v2");
  const active = [
    ...(unread ? [{ key: "unread", label: t("crmInbox.filter.unread"), clear: onUnread }] : []),
    ...(tagName ? [{ key: "tag", label: tagName, clear: onClearTag }] : []),
    ...(search ? [{ key: "search", label: `${t("crmInbox.search")}: ${search}`, clear: () => onSearch("") }] : []),
  ];
  return <div className={styles.v2Top}>
    <div className={styles.v2Head}>
      <button type="button" className={`nx-btn ${headButton} !px-3 !py-0 !text-sm`} onClick={onToggleSelect}>
        {!selecting && <SquarePen size={16} aria-hidden />}
        {t(selecting ? "crmInbox.select.done" : "crmInbox.select.editShort")}
      </button>
      <span className="flex-1" />
      {saved}
      <FilterButton presentation={filters} label={t("crmInbox.filter")} active={Boolean(search)} />
    </div>
    {active.length > 0 && <div className={`nx-chips ${styles.v2Chips}`}>
      {active.map((filter) => <button key={filter.key} type="button" aria-label={t("crmClients.filters.remove", { name: filter.label })} onClick={filter.clear}>
        {filter.label}<X size={16} aria-hidden />
      </button>)}
    </div>}
    <FilterSurface presentation={filters} label={t("crmInbox.filter")}>
      <div className="flex flex-col gap-3 pt-1">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-3 text-neutral-500" />
          <Input className="pl-9 max-lg:!text-base" type="search" aria-label={t("crmInbox.search")} placeholder={t("crmInbox.search")}
            maxLength={100} value={search} onChange={(event) => onSearch(event.target.value)} />
        </div>
        <div className="nx-chips">
          <button type="button" className="w-full" aria-pressed={unread} onClick={onUnread}>
            {unreadCount === undefined ? t("crmInbox.filter.unread") : `${t("crmInbox.filter.unread")} · ${unreadCount}`}
          </button>
        </div>
        {tagFilter}
      </div>
    </FilterSurface>
  </div>;
}

export function CrmInboxArchiveV2({ archived, archivedCount, onArchived }: { archived: boolean; archivedCount?: number; onArchived: () => void }) {
  const t = useCrmSalesCopy();
  return <div className="px-3 py-2"><button type="button" className={`${styles.archiveRow} w-full`} aria-expanded={archived} onClick={onArchived}>
    {archived ? <ChevronLeft size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
    {t(archived ? "crmInbox.archive.back" : "crmInbox.archive.open")}
    {!archived && archivedCount !== undefined && <span className="text-xs tabular-nums text-neutral-400">{archivedCount}</span>}
    {!archived && <ChevronRight size={15} aria-hidden />}
  </button></div>;
}
