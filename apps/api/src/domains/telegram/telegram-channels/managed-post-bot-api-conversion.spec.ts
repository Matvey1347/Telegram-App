import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { createTelegramChannelsTestHarness } from './__fixtures__/telegram-channels.test-harness';
import type { UpdateTelegramManagedPostDto } from './dto';

function fixture() {
  const post = {
    id: 'post',
    workspaceId: 'workspace',
    telegramChannelId: 'channel',
    title: 'Post',
    text: '[Link](https://example.com/)',
    imageUrls: ['https://example.com/photo.jpg'],
    mediaItems: [],
    buttonRows: [],
    scheduledAt: new Date(Date.now() + 60 * 60_000),
    telegramScheduledMessageIds: ['17'],
    sourceType: 'MTPROTO',
    sourceId: 'account',
    scheduleMode: 'TELEGRAM_NATIVE',
    status: 'SCHEDULED',
    telegramRemoteStatus: 'SCHEDULED',
    publicationSlotId: 'slot',
    publishMode: 'MEDIA_WITH_CAPTION',
  };
  const writes: PrismaWrite[] = [];
  let committed = false;
  const prisma = {
    telegramManagedPost: {
      findFirst: jest
        .fn<
          Promise<(typeof post & { captionLengthMaxUsed?: number }) | null>,
          [{ where: Record<string, unknown> }]
        >()
        .mockResolvedValue(post),
      update: jest.fn(({ where, data }: PrismaWrite) => {
        writes.push({ where, data });
        return Promise.resolve({
          ...post,
          ...Object.fromEntries(
            Object.entries(data).filter(([, value]) => value !== undefined),
          ),
        });
      }),
    },
    telegramChannel: {
      findFirstOrThrow: jest.fn().mockResolvedValue({ telegramChatId: '123' }),
    },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      const result = await run(prisma);
      committed = true;
      return result;
    },
  };
  const sources = {
    sourcesForChannel: jest.fn().mockResolvedValue([
      {
        sourceType: 'BOT',
        sourceId: 'bot',
        permissions: { canPostMessages: true },
      },
    ]),
  };
  const service = createTelegramChannelsTestHarness(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    sources as never,
    {} as never,
  );
  const checkBotPublishingAccess = jest.fn().mockResolvedValue(true);
  const cancelScheduledManagedPost = jest
    .fn()
    .mockResolvedValue('native-cancel-acked:claim');
  service['workspace'] = jest.fn().mockResolvedValue('workspace');
  service['createManagedPostRevision'] = jest.fn();
  service['attachManagedPostIcons'] = jest.fn((posts: unknown[]) =>
    Promise.resolve(posts),
  );
  service['isProductionDeliveryRuntime'] = jest.fn().mockReturnValue(true);
  service['checkBotPublishingAccess'] = checkBotPublishingAccess;
  service['cancelScheduledManagedPost'] = cancelScheduledManagedPost;
  return {
    checkBotPublishingAccess,
    cancelScheduledManagedPost,
    prisma,
    post,
    writes,
    isCommitted: () => committed,
    convert: (
      dto: UpdateTelegramManagedPostDto = {
        convertNativeScheduleToBotApi: true,
      },
    ) => service.updateManagedPost('user', 'channel', 'post', dto),
  };
}

type PrismaWrite = {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
};

it('keeps content and slot, projects the acknowledged cancellation, and wakes after commit', async () => {
  const {
    convert,
    checkBotPublishingAccess,
    cancelScheduledManagedPost,
    post,
    writes,
    isCommitted,
  } = fixture();
  const wake = jest.fn(() => expect(isCommitted()).toBe(true));
  scheduledTaskWakeNotifier.on('changed', wake);
  try {
    await expect(convert()).resolves.toMatchObject({
      text: post.text,
      imageUrls: post.imageUrls,
      buttonRows: [],
      publicationSlotId: 'slot',
      scheduledAt: post.scheduledAt,
      sourceType: 'BOT',
      sourceId: 'bot',
      scheduleMode: 'LOCAL',
      botOnlySchedule: true,
      telegramScheduledMessageIds: [],
      telegramRemoteStatus: 'NONE',
    });
    expect(checkBotPublishingAccess.mock.invocationCallOrder[0]).toBeLessThan(
      cancelScheduledManagedPost.mock.invocationCallOrder[0],
    );
    expect(writes[0].where).toMatchObject({
      deliveryClaimOwner: 'native-cancel-acked:claim',
      scheduledAt: post.scheduledAt,
    });
    expect(wake).toHaveBeenCalledWith('telegram.managed_posts.reconcile_due');
  } finally {
    scheduledTaskWakeNotifier.off('changed', wake);
  }
});

it('can project a replacement caption together with the Bot API schedule', async () => {
  const { convert, cancelScheduledManagedPost, post, writes } = fixture();
  await expect(convert({
    convertNativeScheduleToBotApi: true,
    text: 'Replacement caption',
  })).resolves.toMatchObject({
    text: 'Replacement caption',
    scheduleMode: 'LOCAL',
    scheduledAt: post.scheduledAt,
    publicationSlotId: post.publicationSlotId,
  });
  expect(cancelScheduledManagedPost).toHaveBeenCalledWith(
    'workspace',
    expect.objectContaining({ text: post.text }),
    expect.anything(),
  );
  expect(writes).toHaveLength(1);
});

it('scopes conversion to scheduled organic posts with no pending move', async () => {
  const { convert, prisma, cancelScheduledManagedPost } = fixture();
  prisma.telegramManagedPost.findFirst.mockResolvedValue(null);
  await expect(convert()).rejects.toThrow();
  expect(
    prisma.telegramManagedPost.findFirst.mock.calls[0][0].where,
  ).toMatchObject({
    workspaceId: 'workspace',
    telegramChannelId: 'channel',
    id: 'post',
    status: 'SCHEDULED',
    sourceType: 'MTPROTO',
    postBatchDelivery: { is: null },
    adSalePlacements: { none: {} },
    mutualPromotionDelivery: { is: null },
    botAdLink: { is: null },
    scheduleTargetAt: null,
  });
  expect(cancelScheduledManagedPost).not.toHaveBeenCalled();
});

it('retains the native schedule when the posting bot cannot be verified', async () => {
  const {
    convert,
    checkBotPublishingAccess,
    cancelScheduledManagedPost,
    writes,
  } = fixture();
  checkBotPublishingAccess.mockResolvedValue(false);
  await expect(convert()).rejects.toThrow('posting permission');
  expect(cancelScheduledManagedPost).not.toHaveBeenCalled();
  expect(writes).toHaveLength(0);
});

it('rejects a conversion that would split an existing premium caption', async () => {
  const { convert, cancelScheduledManagedPost, post, prisma } = fixture();
  prisma.telegramManagedPost.findFirst.mockResolvedValue({
    ...post,
    text: 'a'.repeat(1025),
    captionLengthMaxUsed: 4096,
  });
  await expect(convert()).rejects.toThrow('original message layout');
  expect(cancelScheduledManagedPost).not.toHaveBeenCalled();
});

it('does not wake local delivery when cancellation was not acknowledged', async () => {
  const { convert, cancelScheduledManagedPost, writes } = fixture();
  cancelScheduledManagedPost.mockRejectedValue(
    new Error('Lost acknowledgement'),
  );
  const wake = jest.fn();
  scheduledTaskWakeNotifier.on('changed', wake);
  try {
    await expect(convert()).rejects.toThrow('Lost acknowledgement');
    expect(writes).toHaveLength(0);
    expect(wake).not.toHaveBeenCalled();
  } finally {
    scheduledTaskWakeNotifier.off('changed', wake);
  }
});
