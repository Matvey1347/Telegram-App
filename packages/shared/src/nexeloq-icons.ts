import type { ResolvedEmoji } from "./types/resolved-emoji";

/**
 * Единый словарь иконок Nexeloq для веба, Telegram-бота и отчётов.
 * Здесь только поверхностно-независимые значения: ключ, обычный emoji-фолбэк
 * (виден, если кастомный emoji недоступен) и русская подпись. Telegram
 * custom emoji id и SVG-рисунки собраны здесь же в `nexeloqIconPresentation`:
 * один `ResolvedEmoji` для веба (IconAvatar), бота и отчётов.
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
  clock: { fallback: "🕒", label: "Время", kind: "action" },
  trash: { fallback: "🗑️", label: "Удалить", kind: "action" },
} as const;

export type NexeloqIconKey = keyof typeof NEXELOQ_ICONS;

export const NEXELOQ_ICON_KEYS = Object.keys(NEXELOQ_ICONS) as NexeloqIconKey[];

export function nexeloqIconFallback(key: NexeloqIconKey): string {
  return NEXELOQ_ICONS[key].fallback;
}

// https://t.me/addemoji/nexeloq_ai_report_v1_by_nexeloq_bot
// Each glyph shares a 100 × 100 Telegram canvas.
const artwork = {
  draft: ["#5043B8", "M33 25h23l12 12v37H33z M56 25v13h12 M42 49h17 M42 59h17"],
  schedule: [
    "#255AAA",
    "M30 33h40v38H30z M40 26v14 M60 26v14 M30 46h40 M43 57h3 M55 57h3",
  ],
  stock: [
    "#4356A5",
    "M29 40l21-12 21 12v23L50 75 29 63z M29 40l21 12 21-12 M50 52v23",
  ],
  costs: ["#6B4099", "M28 34h44v32H28z M28 45h44 M37 56h11"],
  successful: ["#187653", "M35 51l10 10 21-22"],
  failed: ["#AB3654", "M38 38l24 24 M62 38L38 62"],
  planning: [
    "#6550A9",
    "M32 36h36 M32 50h36 M32 64h36 M43 31v10 M57 45v10 M47 59v10",
  ],
  total: ["#394369", "M36 28h28v44l-7-5-7 5-7-5-7 5z M44 41h12 M44 52h12"],
  error: ["#A45224", "M50 28l24 41H26z M50 44v9 M50 61h.1"],
  days: [
    "#255AAA",
    "M30 33h40v38H30z M40 26v14 M60 26v14 M30 46h40 M38 57h5 M48 57h5 M58 57h5 M38 64h5 M48 64h5",
  ],
  ok: ["#187653", "M35 51l10 10 21-22"],
  alert: ["#AB3654", "M50 30v24 M50 66h.1"],
  clock: ["#255AAA", "M50 28a22 22 0 1 0 .01 0z M50 38v13l9 6"],
  trash: [
    "#A45224",
    "M32 38h36 M43 38v-7h14v7 M36 38l3 34h22l3-34 M46 48v16 M54 48v16",
  ],
} as const satisfies Record<NexeloqIconKey, readonly [string, string]>;

const documentIds: Record<NexeloqIconKey, string> = {
  draft: "5834537802590593586",
  schedule: "5834571775781905363",
  stock: "5834787473334478007",
  costs: "5834750764248997556",
  successful: "5834678995345482162",
  failed: "5837148885008523037",
  planning: "5834548363915176492",
  total: "5836810772298080408",
  error: "5834795539283059232",
  days: "5841308393330974958",
  ok: "5841727947211287271",
  alert: "5841332462327702285",
  clock: "5841588012881813903",
  trash: "5843624969841418513",
};

export function nexeloqIconPresentation(key: NexeloqIconKey): ResolvedEmoji {
  const [fill, path] = artwork[key];
  const value = nexeloqIconFallback(key);
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">',
    `<circle cx="50" cy="50" r="46" fill="${fill}"/>`,
    `<path d="${path}" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`,
    "</svg>",
  ].join("");
  return {
    type: "unicode",
    value,
    telegramCustomEmojiId: documentIds[key],
    telegramCustomEmojiKind: "STATIC",
    telegramCustomEmojiAssetUrl: `data:image/svg+xml,${encodeURIComponent(svg)}`,
  };
}
