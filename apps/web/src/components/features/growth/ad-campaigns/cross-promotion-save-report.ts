import type { CrossPromotionSaveReport } from "@telegram-system/shared";

/**
 * What a save of a started plan did in Telegram. `failed` slots stay as they
 * were in the plan; the form stays open so the user retries them.
 */
export function summarizeSaveReport(report: CrossPromotionSaveReport | undefined) {
  const failed = report?.failed.length ?? 0;
  const done = (report?.removed?.length ?? 0) + (report?.moved?.length ?? 0) + (report?.edited?.length ?? 0);
  return { failed, total: failed + done, partial: failed > 0 };
}
