import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  NEXELOQ_ICON_KEYS,
  NEXELOQ_ICONS,
  nexeloqIconPresentation,
} from '@telegram-system/shared';
import { telegramCustomEmojiHtmlFallback } from './telegram-bot-icon-source';
import { nexeloqIconHtml } from './nexeloq-icon-html';

describe('Nexeloq icon source', () => {
  it('covers every meaning once: unique fallbacks, unique numeric custom emoji ids', () => {
    const fallbacks = NEXELOQ_ICON_KEYS.map(
      (key) => NEXELOQ_ICONS[key].fallback,
    );
    const ids = NEXELOQ_ICON_KEYS.map((key) => {
      const icon = nexeloqIconPresentation(key);
      return icon.type === 'unicode' ? icon.telegramCustomEmojiId : null;
    });
    expect(NEXELOQ_ICON_KEYS).toHaveLength(51);
    expect(new Set(fallbacks).size).toBe(fallbacks.length);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^\d{15,}$/.test(id ?? ''))).toBe(true);
  });

  it('renders a custom emoji whose ALT is the plain fallback', () => {
    const html = nexeloqIconHtml('successful');
    expect(html).toMatch(/^<tg-emoji emoji-id="\d+">✅<\/tg-emoji>$/);
    expect(telegramCustomEmojiHtmlFallback(`${html} Done`)).toBe('✅ Done');
  });
});

const SYSTEM_BOT = join(
  __dirname,
  '../../../domains/telegram/telegram-system-bot',
);
// Templates already moved to the shared source. Add a file here when it is migrated;
// a bare emoji in any of them fails this test.
const MIGRATED = [
  'telegram-system-bot-presentation.ts',
  'telegram-system-bot-post-flow.presentation.ts',
];

describe('Nexeloq Bot templates', () => {
  it.each(MIGRATED)('%s has no bare emoji outside the icon source', (file) => {
    const source = readFileSync(join(SYSTEM_BOT, file), 'utf8');
    const bare = source.match(/[\p{Extended_Pictographic}]/gu) ?? [];
    expect(bare).toEqual([]);
  });
});
