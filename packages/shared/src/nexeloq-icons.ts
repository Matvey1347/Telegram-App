/**
 * Единый словарь иконок Nexeloq для веба, Telegram-бота и отчётов.
 * Здесь только поверхностно-независимые значения: ключ, обычный emoji-фолбэк
 * (виден, если кастомный emoji недоступен) и русская подпись. Telegram
 * custom emoji id и SVG-рисунки живут в API (autopilot-report-icons.ts).
 */
export const NEXELOQ_ICONS = {
  draft: { fallback: "📝", label: "Черновик", kind: "action" },
  schedule: { fallback: "📅", label: "В расписании", kind: "action" },
  stock: { fallback: "📦", label: "Запас", kind: "action" },
  costs: { fallback: "💳", label: "Расходы", kind: "action" },
  successful: { fallback: "✅", label: "Готово", kind: "status" },
  failed: { fallback: "❌", label: "С ошибкой", kind: "status" },
  planning: { fallback: "🧩", label: "Планирование", kind: "action" },
  total: { fallback: "🧾", label: "Всего", kind: "action" },
  error: { fallback: "⚠️", label: "Ошибка", kind: "status" },
  days: { fallback: "🗓", label: "Дни", kind: "action" },
  ok: { fallback: "🟢", label: "В порядке", kind: "status" },
  alert: { fallback: "🔴", label: "Внимание", kind: "status" },
} as const;

export type NexeloqIconKey = keyof typeof NEXELOQ_ICONS;

export const NEXELOQ_ICON_KEYS = Object.keys(NEXELOQ_ICONS) as NexeloqIconKey[];

export function nexeloqIconFallback(key: NexeloqIconKey): string {
  return NEXELOQ_ICONS[key].fallback;
}
