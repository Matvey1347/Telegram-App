import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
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
