import type { TranslationCatalog } from "@/i18n/types";

const navigation = {
  "common.previous": "Previous",
  "common.next": "Next",
  "common.pagination.label": "Pagination",
  "common.pagination.previous": "Previous page",
  "common.pagination.next": "Next page",
  "common.pagination.goToPage": "Go to page {page}",
  "common.pagination.pageOf": "Page {page} of {total}",
  "common.pagination.showing": "Showing {from} to {to} of {total} results",
  "common.pagination.rowsPerPage": "Rows per page",
} as const satisfies TranslationCatalog;

export default navigation;
