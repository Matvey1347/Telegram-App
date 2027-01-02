import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import {
  readAutopilotBatchRequest,
  withAutopilotLease,
} from './telegram-ai-posting-autopilot-batch-request';
import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';
import { TelegramAiPostingRunStopped } from './telegram-ai-posting-progress';
import { TelegramAiPostingTestRunService } from './telegram-ai-posting-test-run.service';

type Row = Record<string, unknown> & {
  version: number;
  status: string;
  publications: { items: { topic: string; savedPostId: string | null }[] };
};

/** The real generator and the real draft saving over one stored test run. */
function pipeline(image: (topic: string) => Promise<unknown>) {
  const row = {
    id: 'run-1',
    version: 1,
    status: 'RUNNING',
    settingsVersion: 1,
    operations: [],
    publications: { items: [] },
  } as unknown as Row;
  const drafts: string[] = [];
  const update = ({
    where,
    data,
  }: {
    where: { version?: number; status?: string };
    data: Record<string, unknown>;
  }) => {
    if (where.version !== undefined && where.version !== row.version)
      return Promise.resolve({ count: 0 });
    const { version, ...rest } = JSON.parse(JSON.stringify(data)) as {
      version?: { increment: number };
    };
    Object.assign(row, rest);
    row.version += version?.increment ?? 0;
    return Promise.resolve({ count: 1 });
  };
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: (work: (tx: unknown) => unknown) => work(prisma),
    channelAvatarEmojiAsset: { findMany: jest.fn().mockResolvedValue([]) },
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({ title: 'Editorial' }),
    },
    telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    telegramAiPostingSettings: {
      findFirst: jest.fn().mockResolvedValue({
        configuration: { language: 'en', imageMode: 'ai' },
        configurationVersion: 1,
      }),
    },
    telegramAiPostingGeneration: { create: jest.fn() },
    aiOperation: { updateMany: jest.fn() },
    telegramAiPostingTestRun: {
      create: jest.fn().mockResolvedValue({ id: 'run-1', version: 1 }),
      aggregate: jest.fn().mockResolvedValue({ _sum: { requestedCount: 0 } }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(() =>
        Promise.resolve(JSON.parse(JSON.stringify(row)) as Row),
      ),
      update: jest.fn(update),
      updateMany: jest.fn(update),
    },
  };
  const topics = ['First useful topic', 'Second useful topic', 'Third topic'];
  // Posts of one batch must differ: a near-duplicate is not saved.
  const texts = ['Morning light wakes a garden', 'Ships leave their harbour late', 'Bread needs patience and heat'];
  const gateway = {
    execute: ({ category, input }: { category: string; input: string }) => {
      const topic =
        topics.find((item) => input.includes(`Topic: ${item}`)) ?? '';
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
              ? JSON.stringify({ topics })
              : category === 'TELEGRAM_POSTING_REVIEW'
                ? '{"approved":true,"reasons":[]}'
                : JSON.stringify({
                    title: topic,
                    text: `${texts[topics.indexOf(topic)]} 🌿`,
                    imagePrompt: topic,
                  }),
        },
      });
    },
  };
  const images = {
    resolve: async ({ topic }: { topic: string }) => ({
      image: await image(topic),
      readiness: 'READY',
    }),
    prepareReferenceSheet: jest
      .fn()
      .mockResolvedValue({ image: null, failed: false }),
    prepareChannelAvatar: jest.fn().mockResolvedValue(null),
  };
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace'),
  };
  const sourceAccess = {
    publishingCapabilitiesForChannel: jest
      .fn()
      .mockResolvedValue({ captionLengthMax: 1024 }),
  };
  const generator = new TelegramAiPostingGeneratorService(
    prisma as never,
    workspace as never,
    gateway as never,
    {
      collect: jest.fn().mockResolvedValue({
        editorialProfile: { language: 'en' },
        history: [],
        existingPosts: [],
        sourceContexts: [],
        imageCandidates: [],
        sourceRefs: [],
      }),
    } as never,
    {
      read: jest.fn().mockResolvedValue({ schedule: null, hypotheses: [] }),
    } as never,
    images as never,
    sourceAccess as never,
  );
  const testRuns = new TelegramAiPostingTestRunService(
    prisma as never,
    workspace as never,
    gateway as never,
    {
      prepareManagedPostCreate: jest.fn((_user, _channel, post: object) =>
        Promise.resolve(post),
      ),
      createManagedPostRecord: jest.fn((_tx, post: { title: string }) => {
        drafts.push(post.title);
        return Promise.resolve({ id: `draft-${drafts.length}`, text: '' });
      }),
    } as never,
    { createManagedPostRevision: jest.fn() } as never,
    images as never,
    sourceAccess as never,
  );
  return { row, drafts, generator, testRuns };
}

/** A channel whose settings row keeps what the runs write to it. */
function channel(generator: unknown, testRuns: unknown, count = 10) {
  const settings = {
    id: 'settings',
    mode: 'AUTOPILOT',
    draftExpirationDays: 60,
    configuration: {},
    autopilotLastSummary: { topUpPending: false, batchRequest: { count } },
  };
  const prisma = {
    telegramAiPostingSettings: {
      findFirst: jest.fn(() => Promise.resolve({ ...settings })),
      updateMany: jest.fn(({ data }: { data: object }) => {
        Object.assign(settings, data);
        return Promise.resolve({ count: 1 });
      }),
    },
    workspaceMember: {
      findFirst: jest.fn().mockResolvedValue({ userId: 'owner' }),
    },
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({ title: 'Editorial' }),
    },
    telegramChannelPublicationScheduleAssignment: {
      findFirst: jest.fn().mockResolvedValue({
        selectionMode: 'FULL',
        selectedSlots: [],
        schedule: { slots: [{ id: 'evening', time: '18:00' }] },
      }),
    },
    aiWorkspaceConfig: {
      findUnique: jest.fn().mockResolvedValue({
        enabled: true,
        automaticEnabled: true,
        aiPostingUnlimited: true,
      }),
    },
    aiCategoryConfig: {
      findMany: jest.fn().mockResolvedValue([{}, {}, {}, {}]),
    },
    telegramManagedPost: {
      count: jest.fn().mockResolvedValue(150),
      findMany: jest.fn().mockResolvedValue([]),
    },
    telegramAiPostingAutopilotRun: { update: jest.fn() },
    telegramAiPostingAutopilotStage: { create: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const service = new TelegramAiPostingAutopilotChannelService(
    prisma as never,
    generator as never,
    testRuns as never,
    { occurrencesByChannels: jest.fn().mockResolvedValue({}) } as never,
    {} as never,
    { require: jest.fn() } as never,
  );
  return {
    settings,
    run: () => service.run('workspace', 'channel', 'run', 'worker'),
  };
}

describe('AI Posting Autopilot batch that does not reach its end', () => {
  it('turns each finished post into a draft while the others are still being made', async () => {
    let finish: (image: unknown) => void = () => undefined;
    const slow = new Promise((resolve) => (finish = resolve));
    const image = { url: 'https://media.example/post.jpg' };
    const { row, drafts, generator, testRuns } = pipeline((topic) =>
      topic === 'Second useful topic' ? slow : Promise.resolve(image),
    );
    const { run, settings } = channel(generator, testRuns, 3);

    const running = run();
    while (drafts.length < 2)
      await new Promise((resolve) => setImmediate(resolve));
    expect([...drafts].sort()).toEqual(['First useful topic', 'Third topic']);
    expect(row.status).toBe('RUNNING');
    expect(readAutopilotBatchRequest(settings.autopilotLastSummary)).toBe(1);

    finish(image);
    await expect(running).resolves.toMatchObject({ generated: 3, errors: [] });
    expect(drafts).toHaveLength(3);
    expect(row.status).toBe('COMPLETED');
    expect(
      row.publications.items.map(({ savedPostId }) => savedPostId).sort(),
    ).toEqual(['draft-1', 'draft-2', 'draft-3']);
  });

  it('continues a killed batch with the missing drafts only, and not for ever', async () => {
    const requested: number[] = [];
    const generate = jest.fn(async (...args: unknown[]) => {
      requested.push(args[2] as number);
      const save = args[10] as (ready: object) => Promise<unknown>;
      // The process saves three posts of the first batch and dies.
      for (let index = 0; requested.length === 1 && index < 3; index++)
        await save({
          runId: 'run',
          index,
          version: index + 1,
          publication: {},
        });
      throw new TelegramAiPostingRunStopped();
    });
    const reviewPublication = jest.fn(
      (_user, _channel, _run, index: number, version: number) =>
        Promise.resolve({
          version: version + 1,
          publications: Array.from({ length: index + 1 }, () => ({
            savedPostId: `draft-${index}`,
          })),
        }),
    );
    const { run, settings } = channel({ generate }, { reviewPublication });

    await expect(run()).resolves.toMatchObject({ generated: 3 });
    expect(settings.autopilotLastSummary).toEqual({
      topUpPending: false,
      batchRequest: { count: 7, runs: 0 },
    });
    for (let restart = 0; restart < 8; restart++) await run();
    expect(requested).toEqual([10, 7, 7, 7, 7, 7]);
  });

  it('does not give up a batch that every redeploy interrupts but that moves on', async () => {
    const requested: number[] = [];
    const generate = jest.fn(async (...args: unknown[]) => {
      requested.push(args[2] as number);
      const save = args[10] as (ready: object) => Promise<unknown>;
      await save({ runId: 'run', index: 0, version: 1, publication: {} });
      throw new TelegramAiPostingRunStopped();
    });
    const reviewPublication = jest.fn().mockResolvedValue({
      version: 2,
      publications: [{ savedPostId: 'draft' }],
    });
    const { run, settings } = channel({ generate }, { reviewPublication }, 8);

    for (let restart = 0; restart < 8; restart++) await run();
    expect(requested).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    expect(readAutopilotBatchRequest(settings.autopilotLastSummary)).toBe(0);
  });

  it('renews the lease of a batch longer than an hour and stops with it', async () => {
    jest.useFakeTimers();
    try {
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      const where = { autopilotLeaseOwner: 'worker' };
      let finish: () => void = () => undefined;
      const work = withAutopilotLease(
        { telegramAiPostingSettings: { updateMany } } as never,
        where,
        () => new Promise<void>((resolve) => (finish = resolve)),
      );
      await jest.advanceTimersByTimeAsync(90 * 60_000);
      expect(updateMany).toHaveBeenCalledTimes(9);
      const [{ where: renewed, data }] = updateMany.mock.lastCall as [
        { where: object; data: { autopilotLeaseExpiresAt: Date } },
      ];
      expect(renewed).toMatchObject(where);
      expect(+data.autopilotLeaseExpiresAt - Date.now()).toBe(60 * 60_000);
      finish();
      await work;
      await jest.advanceTimersByTimeAsync(60 * 60_000);
      expect(updateMany).toHaveBeenCalledTimes(9);
    } finally {
      jest.useRealTimers();
    }
  });

  it('lets a stopping process exit while a batch hangs', () => {
    const setInterval = jest.spyOn(global, 'setInterval');
    void withAutopilotLease(
      {} as never,
      {},
      () => new Promise<void>(() => undefined),
    );
    const timer = setInterval.mock.results[0].value as NodeJS.Timeout;
    setInterval.mockRestore();
    expect(timer.hasRef()).toBe(false);
    clearInterval(timer);
  });
});
