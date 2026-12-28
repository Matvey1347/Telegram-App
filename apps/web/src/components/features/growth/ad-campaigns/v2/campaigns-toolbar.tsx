"use client";

import { SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/v2/primitives";
import { SortControl, SquareButton, useSortText } from "@/components/ui/v2/sort-control";
import { useI18n } from "@/providers/i18n-provider";
import { type AdCampaignSort, joinSort, splitSort, useCampaignSortOptions } from "../ad-campaign-sort-menu";

const USUAL: AdCampaignSort = "date_desc";

/** Sorting and filters of the campaigns list in one row above it. */
export function CampaignsToolbar({ sort, onSort, filtersOpen, filtersInDialog, onFilters }: {
  sort: AdCampaignSort;
  onSort: (sort: AdCampaignSort) => void;
  filtersOpen: boolean;
  /** On a phone the filters open as a window, on a wide screen as a panel under the row. */
  filtersInDialog: boolean;
  onFilters: () => void;
}) {
  const { t } = useI18n();
  const { sortedBy } = useSortText();
  const options = useCampaignSortOptions();
  const { field, direction } = splitSort(sort);
  const label = options.find((option) => option.value === field)?.label ?? field;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {sort !== USUAL && (
        <Button variant="secondary" onClick={() => onSort(USUAL)}>{sortedBy(label, direction)}<X size={16} /></Button>
      )}
      <div className="ml-auto flex items-center gap-2">
        <SortControl field={field} direction={direction} options={options}
          onSort={(nextField, nextDirection = direction) => onSort(joinSort(nextField, nextDirection))} />
        <SquareButton label={t("common.filters")} aria-expanded={filtersOpen} onClick={onFilters}
          aria-haspopup={filtersInDialog ? "dialog" : undefined} aria-controls={filtersInDialog ? undefined : "filter-panel"}>
          <SlidersHorizontal size={18} aria-hidden />
        </SquareButton>
      </div>
    </div>
  );
}
