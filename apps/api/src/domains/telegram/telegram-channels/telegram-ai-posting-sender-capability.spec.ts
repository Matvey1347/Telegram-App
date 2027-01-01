import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';
import { telegramAiPostingVisibleText } from './telegram-ai-posting-render';

describe('AI Posting selected sender', () => {
  it.each([{ captionLengthMax: 1024, viaBot: false, expected: 1024 }, { captionLengthMax: 4096, viaBot: false, expected: 4096 }, { captionLengthMax: 4096, viaBot: true, expected: 1024 }, { captionLengthMax: 4096, viaBot: false, expected: 1024, stale: true }])('generates for sender capacity $captionLengthMax (bot: $viaBot)', async ({ captionLengthMax, viaBot, expected, ...options }) => {
    const prisma = {
      $queryRaw: jest.fn(), $executeRaw: jest.fn().mockResolvedValue(0),
      telegramChannel: { findFirst: jest.fn().mockResolvedValue({ language: 'en', title: 'Channel' }) },
      channelAvatarEmojiAsset: { findMany: jest.fn().mockResolvedValue([]) },
      telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
      telegramAiPostingSettings: { findFirst: jest.fn().mockResolvedValue({
        configuration: { language: 'en', imageMode: 'ai', ending: 'Channel signature', autopilotScheduleViaBot: viaBot,
          lengths: [{ id: 'long', name: 'Long', minCharacters: 1200, maxCharacters: 1500 }] },
        configurationVersion: 1,
      }) },
      telegramAiPostingTestRun: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { requestedCount: 0 } }),
        create: jest.fn().mockResolvedValue({ id: 'run', version: 1 }),
        update: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const sourceAccess = { publishingCapabilitiesForChannel: jest.fn().mockResolvedValue({ captionLengthMax, source: { sourceType: 'MTPROTO', isPremium: captionLengthMax === 4096 }, checkedAt: new Date(Date.now() - ('stale' in options ? 25 * 60 * 60 * 1000 : 0)).toISOString(), isFallback: false }) };
    const gateway = { execute: jest.fn(async ({ category, input }: { category: string; input: string }) => ({
      operation: { category, model: 'test', status: 'SUCCEEDED', actualCost: '0.01', pricingStatus: 'PRICED' },
      result: { reply: category === 'TELEGRAM_POSTING_PLAN' ? '{"topics":["A useful decision"]}'
        : category === 'TELEGRAM_POSTING_REVIEW' ? '{"approved":true,"reasons":[]}'
          : JSON.stringify({ title: 'A practical idea', text: 'A practical detail helps readers make a better decision. '.repeat(input.includes('Shorten') ? 15 : 23) }) },
    })) };
    const sources = { collect: jest.fn().mockResolvedValue({ editorialProfile: { language: 'English' }, history: [], existingPosts: [], sourceContexts: [], imageCandidates: [], sourceRefs: [] }) };
    const planning = { read: jest.fn().mockResolvedValue({ schedule: null, hypotheses: [] }) };
    const images = { prepareChannelAvatar: jest.fn().mockResolvedValue(null), prepareReferenceSheet: jest.fn().mockResolvedValue({ image: null, failed: false }), resolve: jest.fn().mockResolvedValue({ image: { url: 'https://example.com/image.jpg' }, readiness: 'READY' }) };
    const service = new TelegramAiPostingGeneratorService(prisma as never, { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace') } as never, gateway as never, sources as never, planning as never, images as never, sourceAccess as never);
    const result = await service.generate('user', 'channel', 1);
    expect(result.failures).toEqual([]);
    expect(result.generated).toHaveLength(1);
    const length = telegramAiPostingVisibleText(result.generated[0].text).length;
    expect(length).toBeLessThanOrEqual(expected);
    if (expected === 4096) expect(length).toBeGreaterThan(1024);
  });
});
