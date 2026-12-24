import { NEXELOQ_ICONS } from '@telegram-system/shared';
import {
  TELEGRAM_BOT_ACTION_TEXT,
  telegramBotActionRow,
  telegramBotApiActionRow,
  telegramBotEditButtonText,
} from '@api/telegram/shared/bot/telegram-bot-action-buttons';

describe('Telegram bot action buttons', () => {
  it('keeps Back, Cancel and Confirm in one shared order', () => {
    expect(
      telegramBotActionRow({
        confirm: 'confirm-action',
        back: 'back-action',
        cancel: 'cancel-action',
      }),
    ).toEqual([
      { text: '←', callbackData: 'back-action' },
      { text: '❌', callbackData: 'cancel-action' },
      { text: '✅', callbackData: 'confirm-action' },
    ]);
  });

  it('supports Bot API callback_data and omits unavailable actions', () => {
    expect(
      telegramBotApiActionRow({ cancel: 'cancel-action', confirm: 'save' }),
    ).toEqual([
      { text: '❌', callback_data: 'cancel-action' },
      { text: '✅', callback_data: 'save' },
    ]);
  });

  it('owns the shared edit style', () => {
    expect(telegramBotEditButtonText('Workspace')).toBe('✏️ Workspace');
    expect(telegramBotEditButtonText()).toBe(TELEGRAM_BOT_ACTION_TEXT.edit);
  });
});

describe('shared Nexeloq icon vocabulary', () => {
  it('uses the shared fallback glyphs for confirm and cancel', () => {
    expect(TELEGRAM_BOT_ACTION_TEXT.confirm).toBe(
      NEXELOQ_ICONS.successful.fallback,
    );
    expect(TELEGRAM_BOT_ACTION_TEXT.cancel).toBe(NEXELOQ_ICONS.failed.fallback);
  });
});
