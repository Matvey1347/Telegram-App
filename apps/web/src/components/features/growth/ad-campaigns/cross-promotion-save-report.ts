import type { CrossPromotionSaveReport } from "@telegram-system/shared";

/**
 * What a save of a started plan did in Telegram. `failed` slots stay as they
 * were in the plan; the form stays open so the user retries them.
 */
export function summarizeSaveReport(report: CrossPromotionSaveReport | undefined) {
  const failed = report?.failed.length ?? 0;
  const done = (report?.removed?.length ?? 0) + (report?.moved?.length ?? 0) + (report?.edited?.length ?? 0);
  const limited = report?.failed.filter((item) => item.reason === "move-limit").length ?? 0;
  return {
    failed,
    total: failed + done,
    partial: failed > 0,
    /** Failures a repeated save can still help: every failure except a refused move at its limit. */
    retryable: failed - limited,
    moveLimit: limited > 0,
    onlyMoveLimit: failed > 0 && limited === failed,
  };
}

type SaveTranslate = (
  key: "telegramPosts.saveReport.moveLimit" | "telegramPosts.saveReport.partial",
  values?: Record<string, string | number>,
) => string;

/**
 * The problem a partial save reports. The save-again advice covers only the
 * retryable failures; a refused move at its limit is described without advice.
 */
export function savePartialProblem(report: ReturnType<typeof summarizeSaveReport>, translate?: SaveTranslate) {
  const limit = translate?.("telegramPosts.saveReport.moveLimit") ?? MOVE_LIMIT_FALLBACK;
  if (report.onlyMoveLimit) return limit;
  const partial =
    translate?.("telegramPosts.saveReport.partial", { failed: report.retryable, total: report.total }) ??
    `Telegram did not confirm ${report.retryable} of ${report.total} channel changes; save again to retry those.`;
  return report.moveLimit ? `${partial} ${limit}` : partial;
}

/** English fallbacks, used only when no interface language is loaded. */
export const MOVE_LIMIT_FALLBACK =
  "Telegram did not move this post: it has already been moved too many times. Wait for the current moves to settle.";
export const FORMATS_LOADING_FALLBACK =
  "Channel formats are still loading. Try again in a few seconds.";
