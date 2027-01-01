import { TelegramAiPostingTestRunService } from './telegram-ai-posting-test-run.service';

describe('AI Posting review caption capacity', () => {
  it('refuses an overlong edit for a non-Premium sender even for a long editorial assignment', async () => {
    const prisma = {
      telegramAiPostingTestRun: { findFirst: jest.fn().mockResolvedValue({
        version: 1, status: 'COMPLETED', publications: [{ title: 'Post', text: 'Original', imageUrl: 'https://example.com/image.jpg', status: 'PENDING', editorialMetadata: { length: { minCharacters: 1200 } } }],
      }) },
      telegramAiPostingSettings: { findFirst: jest.fn().mockResolvedValue({ configuration: {} }) },
    };
    const source = { publishingCapabilitiesForChannel: jest.fn().mockResolvedValue({ captionLengthMax: 1024 }) };
    const service = new TelegramAiPostingTestRunService(prisma as never, { resolveWorkspaceIdForUser: async () => 'workspace' } as never, {} as never, {} as never, {} as never, {} as never, source as never);
    await expect(service.reviewPublication('user', 'channel', 'run', 0, 1, 'edit', 'A'.repeat(1100)))
      .rejects.toThrow('AI_POSTING_EDIT_TEXT_INVALID');
  });
});
