import type { CrossPromotionSaveReport } from "@telegram-system/shared";

export function formatsUnavailableMessage(error: boolean, locale?: string) {
  if (error) return locale === "ru" ? "Не удалось загрузить форматы каналов. Обновите страницу." : "Could not load channel formats. Refresh the page.";
  return locale === "ru" ? "Форматы каналов ещё загружаются. Попробуйте чуть позже." : "Channel formats are still loading. Please try again shortly.";
}

export function moveLimitMessage(otherFailures: number) {
  return otherFailures
    ? "A post has been moved too many times; wait for its previous moves to settle. Other channel changes were not confirmed by Telegram."
    : "This post has been moved too many times. Wait for the previous moves to settle.";
}

/**
 * What a save of a started plan did in Telegram. `failed` slots stay as they
 * were in the plan; the form stays open and explains the failure.
 */
export function summarizeSaveReport(report: CrossPromotionSaveReport | undefined) {
  const failed = report?.failed.length ?? 0;
  const done = (report?.removed?.length ?? 0) + (report?.moved?.length ?? 0) + (report?.edited?.length ?? 0);
  const limitCount = report?.failed.filter((slot) => slot.error === "MANAGED_POST_MOVE_TIMES_LIMIT").length ?? 0;
  return { failed, total: failed + done, partial: failed > 0, moveLimit: limitCount > 0, otherFailures: failed - limitCount };
}
