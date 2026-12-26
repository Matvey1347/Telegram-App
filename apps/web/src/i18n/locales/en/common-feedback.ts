import type { TranslationCatalog } from "@/i18n/types";

const feedback = {
  "common.loading": "Loading…",
  "common.noData": "No data",
  "common.noResults": "No results",
  "common.searching": "Searching…",
  "common.saving": "Saving…",
  "common.waitingForServer": "Waiting for the server…",
  "common.successful": "successful",
  "common.failed": "failed",
  "common.skipped": "skipped",
  "common.completed": "Completed",
  "common.operation.loading": "Working…",
  "common.operation.success": "Action completed.",
  "common.operation.info": "Operation completed.",
  "common.loadingTranslations": "Loading translations…",
  "common.deleted": "Deleted.",
  "common.feedback.created": "Created successfully.",
  "common.feedback.saved": "Saved successfully.",
  "common.feedback.deleted": "Deleted successfully.",
  "common.error.short": "Something went wrong.",
  "common.empty": "No data yet.",
  "common.success": "Success",
  "common.information": "Information",
  "common.processing": "Processing",
  "common.error.generic": "Something went wrong. Please try again.",
  "common.error.server":
    "The server could not complete this action. Please try again.",
  "common.error.network":
    "Could not connect to the server. Check your connection and try again.",
} as const satisfies TranslationCatalog;

export default feedback;
