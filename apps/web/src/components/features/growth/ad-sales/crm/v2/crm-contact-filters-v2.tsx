"use client";

import type { ReactNode } from "react";
import type { CrmContactSegment } from "@telegram-system/shared";
import { Input, SegmentedControl } from "@/components/ui/v2/primitives";
import { useCrmSalesCopy } from "../crm-sales-copy";
import { CrmFiltersV2 } from "./crm-filters-v2";

export type CrmContactFiltersV2Props = {
  total?: number;
  search: string;
  onSearch: (value: string) => void;
  segment: CrmContactSegment;
  onSegment: (value: CrmContactSegment) => void;
  tags: Array<{ id: string; name: string }>;
  onRemoveTag: (id: string) => void;
  tagFilter: ReactNode;
  exportButton: ReactNode;
};

export function CrmContactFiltersV2({ total, search, onSearch, segment, onSegment, tags, onRemoveTag, tagFilter, exportButton }: CrmContactFiltersV2Props) {
  const t = useCrmSalesCopy();
  const segments: Array<{ value: CrmContactSegment; label: string }> = [
    { value: "ALL", label: t("crmClients.segment.all") },
    { value: "TAGGED", label: t("crmClients.segment.tagged") },
    { value: "UNTAGGED", label: t("crmClients.segment.untagged") },
  ];
  return <div className="mb-3 flex flex-col gap-2">
    <CrmFiltersV2 label={t("crmClients.filters.title")} summary={total === undefined ? undefined : t(total === 1 ? "crmClients.filters.totalOne" : "crmClients.filters.total", { count: total })} active={[
      ...(search.trim() ? [{ key: "search", label: `“${search.trim()}”`, clear: () => onSearch("") }] : []),
      ...(segment === "ALL" ? [] : [{ key: "segment", label: segments.find(({ value }) => value === segment)!.label, clear: () => onSegment("ALL") }]),
      ...tags.map((tag) => ({ key: tag.id, label: tag.name, clear: () => onRemoveTag(tag.id) })),
    ]}>
      <Input value={search} onChange={(event) => onSearch(event.target.value)} placeholder={t("crmClients.filters.search")} aria-label={t("crmClients.filters.search")} />
      <SegmentedControl ariaLabel={t("crmClients.filters.segment")} value={segment} onChange={onSegment} options={segments} />
      {tagFilter}
      {exportButton}
    </CrmFiltersV2>
  </div>;
}
