export function crmChatDayLabel(day: Date, now = new Date()) {
  if (day.toDateString() === now.toDateString()) return "Сегодня";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day.toDateString() === yesterday.toDateString()) return "Вчера";
  return day.toLocaleDateString("ru", {
    day: "numeric",
    month: "long",
    ...(day.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}
