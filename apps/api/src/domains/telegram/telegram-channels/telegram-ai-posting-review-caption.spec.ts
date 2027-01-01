import { telegramAiPostingVisibleText } from './telegram-ai-posting-render';
import { TelegramAiPostingTestRunService } from './telegram-ai-posting-test-run.service';

// Links do not count towards Telegram's caption limit, only the text a reader sees does.
const LINK = `[Channel](https://t.me/${'a'.repeat(100)})`;
const fitting = `${'A'.repeat(990)} ${LINK}`;
const overlong = `${'A'.repeat(1020)} ${LINK}`;

function setup(text: string, status: string) {
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    telegramAiPostingTestRun: {
      findFirst: jest.fn().mockResolvedValue({
        version: 1, status: 'COMPLETED', operations: [], failures: [], feedback: [],
        publications: [{ title: 'Post', text, imageUrl: 'https://example.com/image.jpg', status, operations: [], editorialMetadata: { length: { minCharacters: 1200 } } }],
      }),
      updateMany,
    },
    telegramAiPostingSettings: { findFirst: jest.fn().mockResolvedValue({ configuration: {} }) },
  };
  const source = { publishingCapabilitiesForChannel: jest.fn().mockResolvedValue({ captionLengthMax: 1024 }) };
  const posts = { prepareManagedPostCreate: jest.fn().mockRejectedValue(new Error('SAVE_REACHED')) };
  const images = { resolve: jest.fn().mockRejectedValue(new Error('IMAGE_REACHED')) };
  const service = new TelegramAiPostingTestRunService(prisma as never, { resolveWorkspaceIdForUser: async () => 'workspace' } as never, {} as never, posts as never, {} as never, images as never, source as never);
  const review = (action: 'edit' | 'approve' | 'save' | 'regenerate-image', value?: string) =>
    service.reviewPublication('user', 'channel', 'run', 0, 1, action, value);
  return { review, updateMany, posts, images };
}

describe('AI Posting review caption capacity', () => {
  it('uses texts whose markup is over the limit on both sides of the visible limit', () => {
    expect(fitting.length).toBeGreaterThan(1024);
    expect(telegramAiPostingVisibleText(fitting).length).toBeLessThanOrEqual(1024);
    expect(telegramAiPostingVisibleText(overlong).length).toBeGreaterThan(1024);
  });

  it('refuses an overlong text for a non-Premium sender even for a long editorial assignment', async () => {
    await expect(setup('Original', 'PENDING').review('edit', overlong)).rejects.toThrow('AI_POSTING_EDIT_TEXT_INVALID');
    await expect(setup(overlong, 'PENDING').review('approve')).rejects.toThrow('AI_POSTING_EDIT_TEXT_INVALID');
    await expect(setup(overlong, 'APPROVED').review('save')).rejects.toThrow('AI_POSTING_EDIT_TEXT_INVALID');
    await expect(setup(overlong, 'PENDING').review('regenerate-image')).rejects.toThrow('AI_POSTING_TELEGRAM_LENGTH_WITH_IMAGE');
  });

  it('accepts a text that fits without its markup', async () => {
    const edit = setup('Original', 'PENDING');
    await edit.review('edit', fitting);
    expect(edit.updateMany).toHaveBeenCalled();
    const approve = setup(fitting, 'PENDING');
    await approve.review('approve');
    expect(approve.updateMany).toHaveBeenCalled();
    await expect(setup(fitting, 'APPROVED').review('save')).rejects.toThrow('SAVE_REACHED');
    const image = setup(fitting, 'PENDING');
    await image.review('regenerate-image').catch(() => undefined);
    expect(image.images.resolve).toHaveBeenCalled();
  });
});
