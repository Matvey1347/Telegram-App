import type { CrossPromotionSaveReport } from "@telegram-system/shared";

/**
 * What a save of a started plan did in Telegram. `failed` slots stay as they
 * were in the plan; the form stays open so the user retries them.
 */
export function summarizeSaveReport(report: CrossPromotionSaveReport | undefined) {
  const failed = report?.failed.length ?? 0;
  const done = (report?.removed?.length ?? 0) + (report?.moved?.length ?? 0) + (report?.edited?.length ?? 0);
  // Every failed channel hit the move limit: asking again cannot help.
  const moveLimit = failed > 0 && (report?.failed.every((item) => item.reason === "move-limit") ?? false);
  return { failed, total: failed + done, partial: failed > 0, moveLimit };
}

/** English fallbacks, used only when no interface language is loaded. */
export const MOVE_LIMIT_FALLBACK =
  "Telegram did not move this post: it has already been moved too many times. Wait for the current moves to settle.";
export const FORMATS_LOADING_FALLBACK =
  "Channel formats are still loading. Try again in a few seconds.";
