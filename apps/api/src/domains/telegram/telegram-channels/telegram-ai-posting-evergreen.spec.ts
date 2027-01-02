import type { TelegramAiPostingDateWindow } from './telegram-ai-posting-date-window';
import { telegramAiPostingEvergreenImageRule } from './telegram-ai-posting-evergreen';
import { buildTelegramAiPostingImagePrompt } from './telegram-ai-posting-visual-direction';
import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';

/** Everything the models are asked for in one run: plan, text, review and the picture. */
async function prompts(
  configuration: Record<string, unknown>,
  mode: 'MANUAL' | 'AUTOMATIC',
  title = 'Editorial',
  greeting = 'Доброго ранку! Нехай день буде лагідним 🌞',
  dateWindows?: TelegramAiPostingDateWindow[],
) {
  const sent: Record<string, string> = {};
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    channelAvatarEmojiAsset: { findMany: jest.fn().mockResolvedValue([]) },
    telegramChannel: { findFirst: jest.fn().mockResolvedValue({ title }) },
    telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    telegramAiPostingSettings: {
      findFirst: jest.fn().mockResolvedValue({
        configuration: { language: 'uk', imageMode: 'ai', ...configuration },
        configurationVersion: 1,
      }),
    },
    telegramAiPostingSettingsVersion: {
      create: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn((callback: (tx: unknown) => unknown) =>
      callback(prisma),
    ),
    telegramAiPostingTestRun: {
      create: jest.fn().mockResolvedValue({ id: 'run-1', version: 1 }),
      aggregate: jest.fn().mockResolvedValue({ _sum: { requestedCount: 0 } }),
      update: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const gateway = {
    execute: jest.fn(
      ({ category, input }: { category: string; input: string }) => {
        sent[category] = input;
        return Promise.resolve({
          operation: {
            category,
            model: 'test',
            status: 'SUCCEEDED',
            actualCost: '0.01',
            pricingStatus: 'PRICED',
          },
          result: {
            reply:
              category === 'TELEGRAM_POSTING_PLAN'
                ? '{"topics":["Тиха розмова за столом"]}'
                : category === 'TELEGRAM_POSTING_REVIEW'
                  ? '{"approved":true,"reasons":[]}'
                  : `{"title":"Доброго ранку","text":"${greeting}","imagePrompt":"A cup on a table"}`,
          },
        });
      },
    ),
  };
  const images = {
    resolve: jest.fn(
      (input: Parameters<typeof buildTelegramAiPostingImagePrompt>[0]) => {
        // The request the picture model receives, built by the real code.
        sent.IMAGE = buildTelegramAiPostingImagePrompt(input, false);
        return Promise.resolve({
          image: { url: 'https://media.example/card.jpg' },
          readiness: 'READY',
        });
      },
    ),
    prepareReferenceSheet: jest
      .fn()
      .mockResolvedValue({ image: null, failed: false }),
    prepareChannelAvatar: jest.fn().mockResolvedValue(null),
  };
  const sources = {
    collect: jest.fn().mockResolvedValue({
      editorialProfile: { language: 'uk' },
      history: [],
      existingPosts: [],
      sourceContexts: [],
      imageCandidates: [],
      sourceRefs: [],
    }),
  };
  const service = new TelegramAiPostingGeneratorService(
    prisma as never,
    { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('ws') } as never,
    gateway as never,
    sources as never,
    {
      read: jest.fn().mockResolvedValue({ schedule: null, hypotheses: [] }),
    } as never,
    images as never,
    { publishingCapabilitiesForChannel: async () => ({ captionLengthMax: 4096, source: { sourceType: 'MTPROTO', isPremium: true }, checkedAt: new Date().toISOString(), isFallback: false }) } as never,
  );
  await service.generate(
    'user',
    'channel',
    1,
    mode,
    mode === 'AUTOMATIC' ? 'autopilot' : undefined,
    undefined, undefined, undefined, undefined, undefined, undefined,
    dateWindows,
  );
  sent.STORED = JSON.stringify(prisma.telegramAiPostingTestRun.update.mock.calls);
  return sent;
}

const stages = [
  'TELEGRAM_POSTING_PLAN',
  'TELEGRAM_POSTING_TEXT',
  'TELEGRAM_POSTING_REVIEW',
  'IMAGE',
];
const marked = (sent: Record<string, string>) =>
  stages.filter((stage) => sent[stage].includes('publication date is unknown'));

describe('AI Posting evergreen drafts', () => {
  it('asks every stage of an automatic run for an undated post, however long the channel description is', async () => {
    const sent = await prompts(
      {
        autopilotEvergreen: true,
        topic: 'т'.repeat(4000),
        style: 'с'.repeat(1200),
      },
      'AUTOMATIC',
    );
    expect(marked(sent)).toEqual(stages);
    expect(sent.IMAGE).toContain('A cup on a table');
  });

  it.each([
    [{}, 'AUTOMATIC' as const],
    [{ autopilotEvergreen: false }, 'AUTOMATIC' as const],
    [{ autopilotEvergreen: true }, 'MANUAL' as const],
  ])(
    'leaves the requests for %j in %s mode as they were',
    async (configuration, mode) => {
      const sent = await prompts(configuration, mode);
      expect(marked(sent)).toEqual([]);
      expect(sent.IMAGE).toContain('A cup on a table');
    },
  );

  it('keeps greetings by time of day for a postcard channel', async () => {
    const sent = await prompts(
      { autopilotEvergreen: true },
      'AUTOMATIC',
      'Улюблені листівки',
    );
    expect(sent.TELEGRAM_POSTING_PLAN).toContain('Greetings by time of day');
    expect(sent.TELEGRAM_POSTING_TEXT).toContain('Greetings by time of day');
    expect(
      (await prompts({ autopilotEvergreen: true }, 'AUTOMATIC'))
        .TELEGRAM_POSTING_TEXT,
    ).not.toContain('Greetings by time of day');
  });

  const seasonal = /snow|season|foliage/iu;
  it.each([
    ['Улюблені листівки', 'На добраніч! Нехай насняться теплі сни 🌙'],
    ['Улюблені листівки', 'Доброго ранку! Нехай день буде лагідним 🌞'],
    ['Листівки Привітання щодня', 'Доброго ранку! Нехай день буде лагідним'],
  ])(
    'asks for an undated card picture in «%s» for «%s»',
    async (title, greeting) => {
      const image = async (autopilotEvergreen: boolean) =>
        (await prompts({ autopilotEvergreen }, 'AUTOMATIC', title, greeting))
          .IMAGE;
      const undated = await image(true);
      expect(undated).toContain(telegramAiPostingEvergreenImageRule);
      expect(
        undated.replace(telegramAiPostingEvergreenImageRule, ''),
      ).not.toMatch(seasonal);
      expect(await image(false)).toMatch(seasonal);
    },
  );

  it('writes a postcard for the season of its slot in every request, also in an evergreen channel', async () => {
    const window = { season: 'summer' as const, month: 7 };
    const sent = await prompts({ autopilotEvergreen: true }, 'AUTOMATIC', 'Улюблені листівки', undefined, [window]);
    expect(marked(sent)).toEqual([]);
    for (const stage of stages) expect(sent[stage]).toMatch(/July.*summer/su);
    expect(sent.IMAGE).not.toMatch(/snow/iu);
    expect(sent.STORED).toContain(JSON.stringify({ dateWindow: window }).slice(1, -1));
  });

  it('writes a holiday post about its holiday without asking for a topic', async () => {
    const window = { date: '2027-08-24', occasion: 'День Незалежності України' };
    const sent = await prompts({ autopilotEvergreen: true }, 'AUTOMATIC', 'Editorial', undefined, [window]);
    expect(sent.TELEGRAM_POSTING_PLAN).toBeUndefined();
    for (const stage of stages.slice(1)) expect(sent[stage]).toContain(window.occasion);
    expect(sent.TELEGRAM_POSTING_TEXT).not.toContain('EVERGREEN RULE');
    expect(sent.STORED).toContain(JSON.stringify({ dateWindow: window }).slice(1, -1));
  });
});
