"use client";

import { SortControl } from "@/components/ui/sort-control";
import type { SortDirection } from "@/components/ui/v2/sort-control";
import { useI18n } from "@/providers/i18n-provider";

export type AdCampaignSort =
  | "date_desc"
  | "date_asc"
  | "cost_desc"
  | "cost_asc"
  | "joined_desc"
  | "joined_asc";

type AdCampaignSortField = "date" | "cost" | "joined";

const OPTION_KEYS = [
  ["date", "ads.sort_date"],
  ["cost", "ads.sort_spend"],
  ["joined", "ads.sort_joined"],
] as const;

export function splitSort(value: AdCampaignSort) {
  const [field, direction] = value.split("_") as [
    AdCampaignSortField,
    SortDirection,
  ];
  return { field, direction };
}

export function joinSort(
  field: AdCampaignSortField,
  direction: SortDirection,
): AdCampaignSort {
  return `${field}_${direction}` as AdCampaignSort;
}

export function useCampaignSortOptions() {
  const { t } = useI18n();
  return OPTION_KEYS.map(([value, key]) => ({ value, label: t(key) }));
}

export function AdCampaignSortMenu({
  value,
  onChange,
}: {
  value: AdCampaignSort;
  onChange: (value: AdCampaignSort) => void;
}) {
  const { t } = useI18n();
  const options = useCampaignSortOptions();
  const current = splitSort(value);
  return (
    <SortControl
      className="w-full sm:w-64"
      field={current.field}
      options={options}
      direction={current.direction === "asc" ? "ASC" : "DESC"}
      fieldLabel={t("ads.sort_by")}
      onFieldChange={(field) => onChange(joinSort(field, current.direction))}
      onDirectionChange={(direction) =>
        onChange(joinSort(current.field, direction === "ASC" ? "asc" : "desc"))
      }
    />
  );
}
