"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/v2/primitives";
import { SortControl, useSortText } from "@/components/ui/v2/sort-control";
import { type AdCampaignSort, joinSort, splitSort, useCampaignSortOptions } from "../ad-campaign-sort-menu";

const USUAL: AdCampaignSort = "date_desc";

/** Sorting of the campaigns list in a row above it; the filters button is beside the section tabs. */
export function CampaignsToolbar({ sort, onSort }: {
  sort: AdCampaignSort;
  onSort: (sort: AdCampaignSort) => void;
}) {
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
      </div>
    </div>
  );
}
