import type { BulkActionResult } from "@/lib/api";
import type { AppLocale } from "@/i18n/types";
import { localizedBulkActionMessage } from "@/lib/features/telegram/telegram-posts-i18n";

type Translate = Parameters<typeof localizedBulkActionMessage>[2];

/** A bulk request that answered 200 but failed for some posts: the modal must stay open. */
export class BulkPartialFailureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BulkPartialFailureError";
  }
}

/** One error message for a result with failed posts, otherwise null. */
export function bulkFailureMessage(
  result: BulkActionResult,
  locale: AppLocale,
  t: Translate,
): string | null {
  if (!result.failedCount) return null;
  const failed = result.results.find((item) => !item.success && !item.skipped);
  if (result.results.length === 1 && failed) {
    return localizedBulkActionMessage(failed, locale, t);
  }
  return t("telegram.posts.bulk.completed", {
    success: result.successCount,
    failed: result.failedCount,
    skipped: result.skippedCount,
  });
}
