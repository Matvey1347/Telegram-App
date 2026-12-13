import type { ResolvedEmoji } from '@telegram-system/shared';

// https://t.me/addemoji/nexeloq_ai_report_v1_by_nexeloq_bot
// The web preview uses the same artwork from apps/web/public/autopilot-report.
const artwork = {
  drafts: ['📝', '5834537802590593586'],
  schedule: ['📅', '5834571775781905363'],
  reserve: ['📦', '5834787473334478007'],
  expenses: ['💳', '5834750764248997556'],
  ready: ['✅', '5834678995345482162'],
  failed: ['❌', '5837148885008523037'],
  planning: ['🧩', '5834548363915176492'],
  errors: ['⚠️', '5834795539283059232'],
} as const;

export function autopilotReportIcon(name: keyof typeof artwork): ResolvedEmoji {
  const [value, telegramCustomEmojiId] = artwork[name];
  return {
    type: 'unicode',
    value,
    telegramCustomEmojiId,
    telegramCustomEmojiKind: 'STATIC',
    telegramCustomEmojiAssetUrl: `/autopilot-report/${name}.png`,
  };
}
