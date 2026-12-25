import type { UiText } from "@/i18n/ui-text";
export function crmChatDayLabel(day: Date, now = new Date(), tx: UiText = (text) => text, locale?: string) {
  if (day.toDateString() === now.toDateString()) return tx("Today");
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day.toDateString() === yesterday.toDateString()) return tx("Yesterday");
  return day.toLocaleDateString(locale ?? "en-US", {
    day: "numeric",
    month: "long",
    ...(day.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}
