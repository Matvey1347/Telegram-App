import type { TranslationCatalog } from "@/i18n/types";

/** The sorting buttons above v2 lists. */
const listSorting = {
  "common.sorting": "Sorting",
  "common.descending": "descending",
  "common.ascending": "ascending",
  "common.change_order": "Order: {now}. Change to: {next}",
} as const satisfies TranslationCatalog;

export default listSorting;
