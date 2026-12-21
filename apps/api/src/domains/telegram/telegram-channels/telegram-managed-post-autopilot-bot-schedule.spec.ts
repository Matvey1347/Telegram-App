import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';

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
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: (work: (tx: unknown) => unknown): unknown => work(prisma),
  };
  const sourcesForChannel = jest
    .fn()
    .mockResolvedValue([mtprotoSource, botSource]);
  const botTokenForSource = jest.fn().mockResolvedValue('test-token');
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
    {} as never,
    { createManagedPostRevision: jest.fn() } as never,
    {} as never,
    {} as never,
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
    publication.scheduleManagedPost(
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
    deliver,
    publication,
    prisma,
    scheduledAt,
    postTable,
    sourcesForChannel,
    botTokenForSource,
    sendJournal,
  };
}

describe('Autopilot Bot API scheduling', () => {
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
    h.postTable.findFirst.mockResolvedValueOnce(null);
    h.postTable.findMany.mockResolvedValueOnce([{ id: 'post' }]);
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
      $queryRaw: jest.fn().mockResolvedValue([]),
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
