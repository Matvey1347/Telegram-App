import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';

const mtprotoSource = {
  sourceId: 'account',
  sourceType: 'MTPROTO',
  permissions: { canPostMessages: true, canDeleteMessages: true },
};
const botSource = { ...mtprotoSource, sourceId: 'bot', sourceType: 'BOT' };

function setup(overrides: Record<string, unknown> = {}) {
  const post = {
    id: 'post',
    workspaceId: 'workspace',
    telegramChannelId: 'channel',
    status: 'DRAFT',
    text: 'Organic content',
    imageUrls: [],
    mediaItems: [],
    buttonRows: [],
    telegramMessageIds: [],
    updatedAt: new Date(),
    ...overrides,
  };
  const postTable = {
    findFirst: jest.fn().mockResolvedValue(post),
    findUnique: jest.fn().mockResolvedValue({ id: post.id }),
    findMany: jest.fn().mockResolvedValue([]),
    update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...post, ...data }),
    ),
  };
  const prisma = {
    telegramManagedPost: postTable,
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({ id: 'channel' }),
    },
    telegramManagedPostScheduleAdmission: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: (work: (tx: unknown) => unknown): unknown => work(prisma),
  };
  const sourcesForChannel = jest
    .fn()
    .mockResolvedValue([mtprotoSource, botSource]);
  const botTokenForSource = jest.fn().mockResolvedValue('test-token');
  const prepareRichPhoto = jest.fn();
  const presentation = new TelegramManagedPostPresentationService(
    new TelegramManagedPostIdentityService(prisma as never),
  );
  const revisionStore = { createManagedPostRevision: jest.fn() };
  const sendJournal = { forPost: jest.fn() };
  const publisher = new TelegramManagedPostPublisherService(
    prisma as never,
    sendJournal as never,
    {} as never,
    { sourcesForChannel } as never,
    {} as never,
    {
      isProductionDeliveryRuntime: () => true,
      botTokenForSource,
      mtprotoChannelReference: () => ({ telegramChatId: '-100123' }),
      refreshSystemBotPublishingAccess: jest.fn(),
    } as never,
    presentation,
    revisionStore as never,
    {} as never,
    { prepareRichPhoto } as never,
    {} as never,
    {} as never,
  );
  const publication = new TelegramManagedPostPublicationService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { workspace: jest.fn().mockResolvedValue(post.workspaceId) } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    publisher,
  );
  const scheduledAt = new Date(Date.now() + 60_000);
  const schedule = () =>
    publication.scheduleManagedPostForUser(
      'editor',
      'channel',
      post.id,
      { scheduledAt: scheduledAt.toISOString() },
      undefined,
      true,
    );
  const deliver = () =>
    publisher.publishManagedPost('workspace', 'channel', post.id);
  return {
    schedule,
    post,
    deliver,
    publication,
    prisma,
    scheduledAt,
    postTable,
    sourcesForChannel,
    botTokenForSource,
    prepareRichPhoto,
    sendJournal,
    revisionStore,
    publisher,
  };
}

describe('Autopilot Bot API scheduling', () => {
  describe('a link to an earlier LOCAL post follows the transport that is really used', () => {
    const linked = (overrides: Record<string, unknown> = {}) => {
      const h = setup({ text: '[target](tg-post:target)', ...overrides });
      h.postTable.findMany.mockResolvedValue([
        {
          id: 'target',
          title: 'Target',
          status: 'SCHEDULED',
          telegramRemoteStatus: 'NONE',
          scheduledAt: new Date(+h.scheduledAt - 30_000),
          scheduleIntentTimes: [],
        } as never,
      ]);
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      Object.assign(h.postTable, { updateMany });
      Object.assign(h.prisma, { telegramManagedPostSendOperation: { deleteMany: jest.fn() } });
      const plain = () =>
        h.publication.scheduleManagedPostForUser('editor', 'channel', 'post', {
          scheduledAt: h.scheduledAt.toISOString(),
        });
      return { ...h, plain, updateMany };
    };

    it('refuses the native schedule and leaves the draft untouched', async () => {
      const h = linked();
      await expect(h.plain()).rejects.toThrow(UnresolvedManagedPostLinksError);
      expect(h.postTable.update).not.toHaveBeenCalled();
      // The facade may only record a failure of a claimed or failed post.
      for (const [{ where }] of h.updateMany.mock.calls as [
        { where: { OR: { status: string }[] } },
      ][])
        expect(where.OR.map(({ status }) => status)).not.toContain('DRAFT');
      expect(
        h.revisionStore.createManagedPostRevision,
      ).not.toHaveBeenCalled();
      expect(h.sendJournal.forPost).not.toHaveBeenCalled();
    });

    it.each([
      ['the channel has no MTProto sender', {}, [botSource]],
      [
        'the post keeps its bot-only schedule',
        { status: 'SCHEDULED', scheduleMode: 'LOCAL', botOnlySchedule: true, telegramScheduledMessageIds: [] },
        undefined,
      ],
      [
        'the post has buttons',
        { buttonRows: [[{ text: 'Open', url: 'https://example.com', style: 'primary' }]] },
        undefined,
      ],
      [
        'the post needs a rich message',
        { text: '# Heading\n[target](tg-post:target)' },
        undefined,
      ],
    ])('schedules through the bot when %s', async (_, overrides, sources) => {
      const h = linked(overrides);
      if (sources) h.sourcesForChannel.mockResolvedValue(sources);
      await expect(h.plain()).resolves.toMatchObject({
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        sourceType: 'BOT',
      });
    });
  });
  it('preserves a LOCAL non-bot-only schedule when a group move requests it', async () => {
    const h = setup({ scheduleMode: 'LOCAL', botOnlySchedule: false });
    await expect(
      h.publisher.publishManagedPost(
        'workspace',
        'channel',
        h.post.id,
        h.scheduledAt,
        'IMAGES_THEN_TEXT',
        'editor',
        false,
        undefined,
        undefined,
        undefined,
        true,
      ),
    ).resolves.toMatchObject({
      status: 'SCHEDULED',
      scheduleMode: 'LOCAL',
      botOnlySchedule: false,
      sourceType: 'BOT',
    });
    expect(h.sendJournal.forPost).not.toHaveBeenCalled();
  });
  it('refuses to schedule a local bot post linking to a draft', async () => {
    const h = setup({ text: '[target](tg-post:target)' });
    h.postTable.findMany.mockResolvedValue([
      { id: 'target', title: 'Target draft', status: 'DRAFT' } as never,
    ]);

    await expect(h.schedule()).rejects.toThrow('Target draft');
    expect(h.postTable.update).not.toHaveBeenCalled();
  });

  it.each(['FAILED', 'missing', 'same time', 'later'])(
    'refuses a local bot post when its target is %s',
    async (state) => {
      const h = setup({ text: '[target](tg-post:target)' });
      const target =
        state === 'missing'
          ? []
          : [
              {
                id: 'target',
                title: 'Target post',
                status: state === 'FAILED' ? 'FAILED' : 'SCHEDULED',
                scheduledAt: new Date(
                  +h.scheduledAt + (state === 'later' ? 1000 : 0),
                ),
                scheduleIntentTimes: [],
              },
            ];
      h.postTable.findMany.mockResolvedValue(target);
      await expect(h.schedule()).rejects.toThrow(
        state === 'missing' ? 'target' : 'Target post',
      );
      expect(h.postTable.update).not.toHaveBeenCalled();
    },
  );

  it('accepts a local bot post when its target is scheduled earlier', async () => {
    const h = setup({ text: '[target](tg-post:target)' });
    h.postTable.findMany.mockResolvedValue([
      {
        id: 'target',
        title: 'Target post',
        status: 'SCHEDULED',
        scheduledAt: new Date(+h.scheduledAt - 1000),
        scheduleIntentTimes: [],
      } as never,
    ]);
    await expect(h.schedule()).resolves.toMatchObject({
      status: 'SCHEDULED',
      scheduleMode: 'LOCAL',
    });
  });

  it('refuses a missing native target even if its recorded time is earlier', async () => {
    const h = setup({ text: '[target](tg-post:target)' });
    h.postTable.findMany.mockResolvedValue([
      {
        id: 'target',
        title: 'Missing target',
        status: 'SCHEDULED',
        scheduledAt: new Date(+h.scheduledAt - 1000),
        telegramRemoteStatus: 'MISSING',
        scheduleIntentTimes: [],
      } as never,
    ]);
    await expect(h.schedule()).rejects.toThrow('Missing target');
    expect(h.postTable.update).not.toHaveBeenCalled();
  });

  it('refuses a missing synchronized Telegram post link', async () => {
    const h = setup({ text: '[target](tg-post:telegram-post:missing)' });
    Object.assign(h.prisma, {
      telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
    });
    await expect(h.schedule()).rejects.toThrow('missing');
    expect(h.postTable.update).not.toHaveBeenCalled();
  });

  it('refuses a published target without a verified Telegram identity', async () => {
    const h = setup({ text: '[target](tg-post:target)' });
    h.postTable.findMany.mockResolvedValue([
      {
        id: 'target',
        title: 'Unverified target',
        status: 'PUBLISHED',
        telegramIdVerificationStatus: 'UNVERIFIED',
      } as never,
    ]);
    await expect(h.schedule()).rejects.toThrow('Unverified target');
    expect(h.postTable.update).not.toHaveBeenCalled();
  });

  it('stores the deadline and Bot API source before waking the deadline queue', async () => {
    const h = setup();
    const wake = jest.fn(() =>
      expect(h.postTable.update).toHaveBeenCalledTimes(1),
    );
    scheduledTaskWakeNotifier.on('changed', wake);
    try {
      await expect(h.schedule()).resolves.toMatchObject({
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        botOnlySchedule: true,
        scheduledAt: h.scheduledAt,
        sourceType: 'BOT',
        sourceId: 'bot',
        telegramScheduledMessageIds: [],
      });
      expect(h.botTokenForSource).toHaveBeenCalledWith('workspace', 'bot');
      expect(wake).toHaveBeenCalledWith('telegram.managed_posts.reconcile_due');
      expect(h.sendJournal.forPost).not.toHaveBeenCalled();
    } finally {
      scheduledTaskWakeNotifier.off('changed', wake);
    }
  });

  it.each(['replay', 'unknown admission', 'lease lost', 'scan limit'] as const)(
    'handles a broken managed link and its dependent in stock-only fill (%s)',
    async (outcome) => {
      const h = setup({ imageUrls: ['https://media.example/photo.jpg'] });
      const scheduledAt = h.scheduledAt.toISOString();
      const next = new Date(+h.scheduledAt + 3_600_000).toISOString();
      const slots = [scheduledAt, next].map((at, i) => ({
        id: `slot-${i}`, time: at.slice(11, 16), at,
      }));
      // A rejected vote must not use up the day's only vote.
      const vote = { modelUsage: { editorialMetadata: { rubric: { name: 'Обираєте наступну тему' } } } };
      const drafts = [
        { ...h.post, id: 'broken', text: '[Link](tg-post:failed)', aiPostingGeneration: vote },
        { ...h.post, id: 'dependent', text: '[Link](tg-post:broken)' },
        ...Array.from({ length: outcome === 'scan limit' ? 39 : 0 }, (_, i) => ({
          ...h.post, id: `another-dependent-${i}`, text: '[Link](tg-post:broken)',
        })),
        { ...h.post, id: 'ready-first', text: 'Ready first', aiPostingGeneration: vote },
        { ...h.post, id: 'ready-second', text: 'Ready second' },
      ];
      const failed = { ...h.post, id: 'failed', status: 'FAILED', telegramRemoteStatus: 'UNKNOWN' };
      const scheduled = new Map<string, string>();
      const generator = { generate: jest.fn() };
      const settings = { findFirst: jest.fn().mockResolvedValue({
        mode: 'AUTOPILOT',
        draftExpirationDays: 60,
        configuration: { autopilotStockOnly: true, autopilotScheduleViaBot: true },
      }) };
      h.postTable.findMany.mockImplementation(async ({ where, take, select }) => {
        if (where.aiPostingGeneration?.is) return []; // no holiday drafts
        if (where.id?.in) {
          if (outcome === 'lease lost') settings.findFirst.mockResolvedValue(null);
          return [failed, ...drafts].filter(({ id }) => where.id.in.includes(id));
        }
        if (select.id) {
          return drafts
            .filter(({ id }) => !scheduled.has(id) && !where.id.notIn.includes(id))
            .slice(0, take);
        }
        return [];
      });
      h.postTable.findFirst.mockImplementation(async ({ where }) => {
        if (where.status?.in) {
          const at = where.scheduledAt ?? where.OR[0].scheduledAt.gte;
          const occupied = [...scheduled.values()].some(
            (deadline) => Math.floor(Date.parse(deadline) / 1000) === Math.floor(+at / 1000),
          );
          return occupied ? h.post : null;
        }
        return drafts.find(({ id }) => id === where.id);
      });
      h.postTable.update.mockImplementation(async (args) => {
        const { where, data } = args as typeof args & {
          where: { id: string };
          data: { scheduledAt: Date };
        };
        scheduled.set(where.id, data.scheduledAt.toISOString());
        if (outcome === 'unknown admission') throw new Error('Database connection lost after write');
        return { ...h.post, ...data };
      });
      const prisma = Object.assign(h.prisma, {
        telegramManagedPost: Object.assign(h.postTable, {
          count: jest.fn(async () => drafts.length - scheduled.size),
        }),
        telegramAiPostingSettings: settings,
        workspaceMember: { findFirst: jest.fn().mockResolvedValue({ userId: 'editor' }) },
        telegramChannelPublicationScheduleAssignment: {
          findFirst: jest.fn().mockResolvedValue({
            selectionMode: 'FULL', selectedSlots: [], schedule: { slots },
          }),
        },
        telegramPublicationScheduleSlot: {
          findFirst: jest.fn(async ({ where }) => ({
            ...slots.find(({ id }) => id === where.id),
            schedule: { workspace: { timezone: 'UTC' } },
          })),
        },
        telegramAiPostingAutopilotRun: { update: jest.fn() },
        telegramAiPostingAutopilotStage: { create: jest.fn() },
        $queryRaw: jest.fn((sql: TemplateStringsArray) =>
          Promise.resolve(sql.join('').includes('pg_try_advisory_xact_lock') ? [{ locked: true }] : []),
        ),
      });
      const service = new TelegramAiPostingAutopilotChannelService(
        prisma as never,
        generator as never,
        {} as never,
        { occurrencesByChannels: async () => ({
          channel: slots.map(({ id, at }) => ({
            kind: 'CONTENT', slotId: id, scheduledAt: at,
            state: [...scheduled.values()].includes(at) ? 'OCCUPIED' : 'AVAILABLE',
          })),
        }) } as never,
        h.publication,
        { require: jest.fn() } as never,
      );
      const run = () => service.run('workspace', 'channel', 'run', 'worker');

      if (outcome === 'replay') {
        await expect(run()).resolves.toMatchObject({
          scheduled: 2, generated: 0, scheduleMode: 'LOCAL', errors: [],
        });
        expect([...scheduled]).toEqual([['ready-first', scheduledAt], ['ready-second', next]]);
        await expect(run()).resolves.toMatchObject({ scheduled: 0, readyDrafts: 2 });
        expect(h.postTable.update).toHaveBeenCalledTimes(2);
      } else if (outcome === 'unknown admission') {
        await expect(run()).resolves.toMatchObject({ status: 'PARTIAL', scheduled: 0 });
        expect([...scheduled]).toEqual([['ready-first', scheduledAt]]);
        expect(h.prisma.telegramManagedPostScheduleAdmission.create).toHaveBeenCalledTimes(1);
      } else if (outcome === 'lease lost') {
        await expect(run()).resolves.toMatchObject({ status: 'STOPPED', scheduled: 0 });
        expect(h.prisma.telegramManagedPostScheduleAdmission.create).not.toHaveBeenCalled();
      } else {
        await expect(run()).resolves.toMatchObject({ scheduled: 0, refillThrough: expect.any(String) });
        const linkChecks = h.postTable.findMany.mock.calls.filter(([{ where }]) => where.id?.in);
        expect(linkChecks).toHaveLength(40);
        expect(h.prisma.telegramManagedPostScheduleAdmission.create).not.toHaveBeenCalled();
      }
      const revised = h.revisionStore.createManagedPostRevision.mock.calls.map(([, { id }]) => id);
      expect(revised).toEqual([...scheduled.keys()]);
      expect(h.botTokenForSource).toHaveBeenCalledTimes(scheduled.size);
      expect(h.prepareRichPhoto).not.toHaveBeenCalled();
      expect(generator.generate).not.toHaveBeenCalled();
      expect(h.sendJournal.forPost).not.toHaveBeenCalled();
    },
  );

  it('schedules a ready Technique photo draft via Bot API with stock-only enabled', async () => {
    const text = 'Т'.repeat(701);
    const photo = 'https://media.example/technique.jpg';
    const h = setup({ text, imageUrls: [photo] });
    const scheduledAt = h.scheduledAt.toISOString();
    const slot = { id: 'editorial', time: scheduledAt.slice(11, 16) };
    const generator = { generate: jest.fn() };
    h.prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel', title: 'Техніка',
    } as never);
    h.postTable.findFirst
      .mockResolvedValueOnce(h.post)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(h.post)
      .mockResolvedValueOnce(null);
    h.postTable.findMany.mockImplementation(
      ({ select }: { select: { revisions?: unknown } }) =>
        Promise.resolve(select.revisions ? [] : [{ id: 'post' }]),
    );
    const prisma = Object.assign(h.prisma, {
      telegramManagedPost: Object.assign(h.postTable, { count: jest.fn().mockResolvedValue(1) }),
      telegramAiPostingSettings: {
        findFirst: jest.fn().mockResolvedValue({
          mode: 'AUTOPILOT',
          draftExpirationDays: 60,
          configuration: { autopilotStockOnly: true, autopilotScheduleViaBot: true },
          autopilotLastSummary: { topUpPending: true },
        }),
      },
      workspaceMember: { findFirst: jest.fn().mockResolvedValue({ userId: 'editor' }) },
      telegramChannelPublicationScheduleAssignment: {
        findFirst: jest.fn().mockResolvedValue({
          selectionMode: 'FULL', selectedSlots: [], schedule: { slots: [slot] },
        }),
      },
      telegramPublicationScheduleSlot: {
        findFirst: jest.fn().mockResolvedValue({ ...slot, schedule: { workspace: { timezone: 'UTC' } } }),
      },
      telegramAiPostingAutopilotRun: { update: jest.fn() },
      telegramAiPostingAutopilotStage: { create: jest.fn() },
      $queryRaw: jest.fn((sql: TemplateStringsArray) =>
        Promise.resolve(sql.join('').includes('pg_try_advisory_xact_lock') ? [{ locked: true }] : []),
      ),
    });
    const service = new TelegramAiPostingAutopilotChannelService(
      prisma as never,
      generator as never,
      {} as never,
      { occurrencesByChannels: jest.fn().mockResolvedValue({
        channel: [{ kind: 'CONTENT', state: 'AVAILABLE', slotId: slot.id, scheduledAt }],
      }) } as never,
      h.publication,
      { require: jest.fn() } as never,
    );

    await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({
      scheduled: 1, generated: 0, scheduleMode: 'LOCAL', errors: [],
    });
    expect(h.postTable.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: 'SCHEDULED', sourceType: 'BOT', botOnlySchedule: true,
        publicationSlotId: slot.id, scheduledAt: h.scheduledAt,
      }),
    }));
    expect(generator.generate).not.toHaveBeenCalled();
    expect(h.sendJournal.forPost).not.toHaveBeenCalled();
  });

  it('rejects a one-photo caption beyond the Rich limit before scheduling', async () => {
    const h = setup({
      text: 'a'.repeat(32_769),
      imageUrls: ['https://example.com/photo.jpg'],
    });
    await expect(h.schedule()).rejects.toThrow(
      'Rich Message formatting limits',
    );
    expect(h.prepareRichPhoto).not.toHaveBeenCalled();
    expect(h.postTable.update).not.toHaveBeenCalled();
  });

  it('keeps a long-caption photo album on the ordinary Bot API path', async () => {
    const h = setup({
      text: 'a'.repeat(1500),
      imageUrls: [
        'https://example.com/first.jpg',
        'https://example.com/second.jpg',
      ],
    });
    await expect(h.schedule()).resolves.toMatchObject({ status: 'SCHEDULED' });
    expect(h.prepareRichPhoto).not.toHaveBeenCalled();
    expect(h.postTable.update.mock.calls[0][0].data).not.toHaveProperty(
      'publishMode',
    );
  });

  it('schedules a photo album linking to a post whose Bot delivery is still pending', async () => {
    const h = setup({
      text: '[Link](tg-post:earlier)',
      imageUrls: [
        'https://example.com/first.jpg',
        'https://example.com/second.jpg',
      ],
    });
    h.postTable.findMany.mockImplementation(async ({ where }) =>
      where.id.in?.includes('earlier')
        ? [{
            ...h.post,
            id: 'earlier',
            status: 'SCHEDULED',
            scheduleMode: 'LOCAL',
            scheduledAt: new Date(+h.scheduledAt - 30_000),
            telegramRemoteStatus: 'NONE',
          }]
        : [],
    );

    await expect(h.schedule()).resolves.toMatchObject({
      status: 'SCHEDULED',
      scheduleMode: 'LOCAL',
      sourceType: 'BOT',
    });
  });

  it('keeps an existing draft eligible for a retry when photo preparation fails', async () => {
    const h = setup({
      text: 'a'.repeat(1500),
      imageUrls: ['https://example.com/photo.jpg'],
    });
    h.prepareRichPhoto.mockRejectedValue(
      new Error('Photo could not be prepared'),
    );
    await expect(h.schedule()).rejects.toThrow('Photo could not be prepared');
    expect(h.postTable.update).not.toHaveBeenCalled();
    expect(h.sendJournal.forPost).not.toHaveBeenCalled();
  });

  it('keeps inline-button drafts out of the Autopilot Bot API queue', async () => {
    const h = setup({
      buttonRows: [
        [{ text: 'Read more', url: 'https://example.com', style: 'default' }],
      ],
    });
    await expect(h.schedule()).rejects.toThrow('without inline buttons');
    expect(h.postTable.update).not.toHaveBeenCalled();
  });

  it('will not create a native schedule when the channel has no eligible bot', async () => {
    const h = setup();
    h.sourcesForChannel.mockResolvedValue([mtprotoSource]);
    await expect(h.schedule()).rejects.toThrow(
      'requires an active workspace bot',
    );
    expect(h.postTable.update).not.toHaveBeenCalled();
  });

  it('will not attempt delivery through MTProto after the stored bot becomes unavailable', async () => {
    const h = setup({
      status: 'PUBLISHING',
      scheduleMode: 'LOCAL',
      botOnlySchedule: true,
      sourceType: 'BOT',
      sourceId: 'bot',
    });
    h.sourcesForChannel.mockResolvedValue([mtprotoSource]);
    await expect(h.deliver()).rejects.toThrow(
      'requires an active workspace bot',
    );
    expect(h.sendJournal.forPost).not.toHaveBeenCalled();
  });

  it('keeps MTProto available for a legacy local schedule', async () => {
    const h = setup({
      status: 'PUBLISHING',
      scheduleMode: 'LOCAL',
      botOnlySchedule: false,
      sourceType: 'BOT',
      sourceId: 'bot',
    });
    h.sourcesForChannel.mockResolvedValue([mtprotoSource]);
    h.sendJournal.forPost.mockImplementation(() => {
      throw new Error('stop before sending');
    });
    await expect(h.deliver()).rejects.toThrow('stop before sending');
    expect(h.sendJournal.forPost).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'MTPROTO', sourceId: 'account' }),
    );
  });
});
