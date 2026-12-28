import type en from "@/i18n/locales/en/list-sorting";

/** The sorting buttons above v2 lists. */
const listSorting = {
  "common.sorting": "Сортировка",
  "common.descending": "по убыванию",
  "common.ascending": "по возрастанию",
  "common.change_order": "Порядок: {now}. Сменить на: {next}",
} as const satisfies Record<keyof typeof en, string>;

export default listSorting;
