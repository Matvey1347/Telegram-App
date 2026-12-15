import type { ResolvedEmoji } from '@telegram-system/shared';

/**
 * Groshly custom-emoji set: https://t.me/addemoji/groshly_emoji_v1_by_nexeloq_bot
 * Single source of "meaning -> custom_emoji_id". Glyph sources: products/finance/assets/emoji.
 * The plain emoji stays the fallback whenever a meaning has no custom emoji.
 */
export const GROSHLY_EMOJI_SET = 'groshly_emoji_v1_by_nexeloq_bot';

export const GROSHLY_EMOJI = {
  food: ['🍽️', '5834889800930303638'],
  groceries: ['🛒', '5834632875986659988'],
  transport: ['🚌', '5836726281701433631'],
  car: ['🚗', '5834604026691330251'],
  fuel: ['⛽', '5836747911156736274'],
  home: ['🏠', '5837001662119551330'],
  utilities: ['💡', '5837040939595474331'],
  health: ['💊', '5837200836932936578'],
  subscriptions: ['🔁', '5836845368259650286'],
  gifts: ['🎁', '5836928235358659188'],
  travel: ['✈️', '5837066408751538296'],
  education: ['🎓', '5836971949535798034'],
  entertainment: ['🎮', '5836727746285281265'],
  shopping: ['🛍️', '5836875974196600967'],
  clothes: ['👕', '5834585021461045772'],
  coffee: ['☕', '5837013730977655522'],
  pets: ['🐾', '5834778943529428244'],
  phone: ['📱', '5834974819807929323'],
  internet: ['🌐', '5834461373647560261'],
  sport: ['🏋️', '5837197680131974010'],
  insurance: ['🛡️', '5836953700219756167'],
  tax: ['🧾', '5834570001960412078'],
  salary: ['💼', '5836794949638562136'],
  freelance: ['💻', '5836961242182329313'],
  investments: ['📈', '5834891643471274453'],
  dividends: ['🪙', '5834419579320805063'],
  bonus: ['⭐', '5836957226387906492'],
  refund: ['↩️', '5837116105818122790'],
  wallet: ['👛', '5834617560133280365'],
  card: ['💳', '5837000584082759806'],
  cash: ['💵', '5834430381163553222'],
  bank: ['🏦', '5836778053237220251'],
  savings: ['🐷', '5834704846753636532'],
  usd: ['💲', '5836754259118399801'],
  eur: ['💶', '5836891410309062614'],
  uah: ['💴', '5836947682970575157'],
  debt: ['📥', '5836730568078795723'],
  lent: ['📤', '5834823868887344070'],
  repaid: ['🤝', '5837116990581383550'],
  overdue: ['⏰', '5834474043801084063'],
  goal: ['🎯', '5836799197361217076'],
  'goal-done': ['🏁', '5837129720864448668'],
  growth: ['🌱', '5834488303092507788'],
  success: ['✅', '5834629229559423231'],
  error: ['❌', '5836770893526737822'],
  warning: ['⚠️', '5836668059124768770'],
  pending: ['⏳', '5836807645561888367'],
  add: ['➕', '5837109482978550649'],
  edit: ['✏️', '5836983722041154801'],
  delete: ['🗑️', '5834617620262824883'],
  welcome: ['✨', '5836737354127123243'],
  empty: ['📭', '5834944235345815082'],
  report: ['📊', '5834540701693518781'],
  bell: ['🔔', '5837120336360906773'],
  lock: ['🔒', '5836751222576521750'],
  settings: ['⚙️', '5836979568807781158'],
  tag: ['🏷️', '5837068234112638708'],
  calendar: ['📅', '5836953979392631020'],
} as const satisfies Record<
  string,
  readonly [fallback: string, customEmojiId: string]
>;

export type GroshlyEmojiKey = keyof typeof GROSHLY_EMOJI;

/** Default plain emoji of finance entities -> the Groshly glyph that replaces it. */
const DEFAULT_GLYPH_BY_PLAIN_EMOJI: Record<string, GroshlyEmojiKey> = {
  '🍽️': 'food',
  '🚗': 'car',
  '🏠': 'home',
  '🔁': 'subscriptions',
  '🛍️': 'shopping',
  '💊': 'health',
  '🎬': 'entertainment',
  '💼': 'salary',
  '🏷️': 'tag',
  '💵': 'cash',
  '💳': 'card',
  '🏦': 'bank',
  '💰': 'wallet',
};

export function groshlyEmoji(key: GroshlyEmojiKey): ResolvedEmoji {
  const [value, id] = GROSHLY_EMOJI[key];
  return {
    type: 'unicode',
    value,
    telegramCustomEmojiId: id,
    telegramCustomEmojiKind: 'STATIC',
  };
}

/** Groshly glyph for a default plain emoji; null keeps the plain emoji. */
export function groshlyEmojiForDefault(
  plainEmoji: string,
): ResolvedEmoji | null {
  const key = DEFAULT_GLYPH_BY_PLAIN_EMOJI[plainEmoji];
  return key
    ? {
        type: 'unicode',
        value: plainEmoji,
        telegramCustomEmojiId: GROSHLY_EMOJI[key][1],
        telegramCustomEmojiKind: 'STATIC',
      }
    : null;
}
