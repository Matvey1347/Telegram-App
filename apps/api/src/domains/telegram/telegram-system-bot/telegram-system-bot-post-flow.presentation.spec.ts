import { TelegramSystemBotWorkflowStatus } from '@prisma/client';
import { nexeloqIconPresentation } from '@telegram-system/shared';
import { renderTelegramSystemBotPostCard } from './telegram-system-bot-post-flow.presentation';

const idOf = (key: 'failed' | 'error') => {
  const icon = nexeloqIconPresentation(key);
  return icon.type === 'unicode' ? icon.telegramCustomEmojiId : null;
};

describe('post flow presentation icons', () => {
  it('shows a failed post with the red failed glyph, not the amber warning', () => {
    const card = renderTelegramSystemBotPostCard({
      workflow: {
        id: 'w1',
        version: 1,
        status: TelegramSystemBotWorkflowStatus.FAILED,
        lastError: 'boom',
      } as never,
      scope: {} as never,
      payload: {} as never,
    });
    expect(card.text).toContain(`emoji-id="${idOf('failed')}"`);
    expect(card.text).not.toContain(`emoji-id="${idOf('error')}"`);
  });
});
