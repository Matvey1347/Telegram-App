import type { CrossPromotionSaveReport } from "@telegram-system/shared";

/**
 * What a save of a started plan did in Telegram. `failed` slots stay as they
 * were in the plan; the form stays open so the user retries them.
 */
export function summarizeSaveReport(report: CrossPromotionSaveReport | undefined) {
  const failed = report?.failed.length ?? 0;
  const done = (report?.removed?.length ?? 0) + (report?.moved?.length ?? 0) + (report?.edited?.length ?? 0);
  const limited = report?.failed.filter((item) => item.reason === "move-limit").length ?? 0;
  const unconfirmed = report?.failed.filter((item) => item.reason === "send-unconfirmed").length ?? 0;
  return {
    failed,
    total: failed + done,
    partial: failed > 0,
    /** Failures a repeated save can still help: not a refused move at its limit, nor a post whose send is not confirmed. */
    retryable: failed - limited - unconfirmed,
    moveLimit: limited > 0,
    sendUnconfirmed: unconfirmed > 0,
  };
}

type SaveTranslate = (
  key:
    | "telegramPosts.saveReport.moveLimit"
    | "telegramPosts.saveReport.partial"
    | "telegramPosts.saveReport.sendUnconfirmed",
  values?: Record<string, string | number>,
) => string;

/**
 * The problem a partial save reports. The save-again advice covers only the
 * retryable failures; a refused move at its limit is described without advice,
 * and a post whose send is not confirmed with what to check first.
 */
export function savePartialProblem(report: ReturnType<typeof summarizeSaveReport>, translate?: SaveTranslate) {
  const reasons = [
    report.moveLimit && (translate?.("telegramPosts.saveReport.moveLimit") ?? MOVE_LIMIT_FALLBACK),
    report.sendUnconfirmed &&
      (translate?.("telegramPosts.saveReport.sendUnconfirmed") ?? SEND_UNCONFIRMED_FALLBACK),
  ].filter(Boolean);
  if (!report.retryable && reasons.length) return reasons.join(" ");
  const partial =
    translate?.("telegramPosts.saveReport.partial", { failed: report.retryable, total: report.total }) ??
    `Telegram did not confirm ${report.retryable} of ${report.total} channel changes; save again to retry those.`;
  return [partial, ...reasons].join(" ");
}

/** English fallbacks, used only when no interface language is loaded. */
export const MOVE_LIMIT_FALLBACK =
  "Telegram did not move this post: it has already been moved too many times. Wait for the current moves to settle.";
const SEND_UNCONFIRMED_FALLBACK =
  "A removed post was kept: Telegram never confirmed its send. Open it in Posts and save its link or, once the checks ended without an answer, confirm that it is not in the channel. Then save the promotion again.";
export const FORMATS_LOADING_FALLBACK =
  "Channel formats are still loading. Try again in a few seconds.";
