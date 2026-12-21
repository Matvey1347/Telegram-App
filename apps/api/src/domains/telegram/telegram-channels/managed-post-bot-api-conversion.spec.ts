import type { TelegramPostMediaItem } from '@telegram-system/shared';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { createTelegramChannelsTestHarness } from './__fixtures__/telegram-channels.test-harness';
import type { UpdateTelegramManagedPostDto } from './dto';

function fixture(caption?: string, queueText = caption ?? 'Link') {
  const post = {
    id: 'post',
    workspaceId: 'workspace',
    telegramChannelId: 'channel',
    title: 'Post',
    text: caption ?? '[Link](https://example.com/)',
    imageUrls: ['https://example.com/photo.jpg'],
    mediaItems: [] as TelegramPostMediaItem[],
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
  let savedPost = post;
  const prisma = {
    telegramManagedPost: {
      findFirst: jest
        .fn<
          Promise<(typeof post & { captionLengthMaxUsed?: number }) | null>,
          [{ where: Record<string, unknown> }]
        >()
        .mockResolvedValueOnce(post)
        .mockResolvedValue(null),
      updateMany: jest.fn(({ where, data }: PrismaWrite) => {
        writes.push({ where, data });
        savedPost = { ...savedPost, ...data };
        return Promise.resolve({ count: 1 });
      }),
      findUniqueOrThrow: jest.fn(async () => savedPost),
    },
    telegramChannel: {
      findFirstOrThrow: jest.fn().mockResolvedValue({ telegramChatId: '123' }),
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
  const deleteScheduledPost = jest.fn().mockResolvedValue(undefined);
  const service = createTelegramChannelsTestHarness(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {
      deleteScheduledPost,
      getScheduledHistory: async () => [
        {
          id: '17',
          date: post.scheduledAt.toISOString(),
          hasMedia: true,
          text: queueText,
        },
      ],
    } as never,
    sources as never,
    {} as never,
  );
  const checkBotPublishingAccess = jest.fn().mockResolvedValue(true);
  const cancelScheduledManagedPost = jest.fn(
    service['cancelScheduledManagedPost'],
  );
  service['workspace'] = jest.fn().mockResolvedValue('workspace');
  service['connectedAccount'] = jest.fn().mockResolvedValue({ id: 'account' });
  service['accountCredentials'] = jest.fn().mockReturnValue({});
  service['createManagedPostRevision'] = jest.fn();
  service['attachManagedPostIcons'] = jest.fn((posts: unknown[]) =>
    Promise.resolve(posts),
  );
  service['isProductionDeliveryRuntime'] = jest.fn().mockReturnValue(true);
  service['checkBotPublishingAccess'] = checkBotPublishingAccess;
  service['cancelScheduledManagedPost'] = cancelScheduledManagedPost;
  const stablePhotoUrl = 'https://storage.example.com/telegram/photo.jpg';
  const preparedMedia = {
    imageUrls: [stablePhotoUrl],
    mediaItems: [{ kind: 'PHOTO', url: stablePhotoUrl }],
  };
  const prepareRichPhoto = jest.fn().mockResolvedValue(preparedMedia);
  service['telegramManagedPostMediaStorageService'].prepareRichPhoto =
    prepareRichPhoto;
  return {
    prepareRichPhoto,
    preparedMedia,
    checkBotPublishingAccess,
    cancelScheduledManagedPost,
    prisma,
    post,
    writes,
    deleteScheduledPost,
    isCommitted: () => savedPost.scheduleMode === 'LOCAL',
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
      publishMode: 'MEDIA_WITH_CAPTION',
      telegramScheduledMessageIds: [],
      telegramRemoteStatus: 'NONE',
    });
    expect(checkBotPublishingAccess.mock.invocationCallOrder[0]).toBeLessThan(
      cancelScheduledManagedPost.mock.invocationCallOrder[0],
    );
    expect(writes).toHaveLength(2);
    expect(writes[0].data).toMatchObject({
      deliveryClaimOwner: expect.stringMatching(/^native-cancel:/),
      botApiConversionIntent: { sourceId: 'bot' },
    });
    expect(writes[1].where).toMatchObject({
      deliveryClaimOwner: writes[0].data.deliveryClaimOwner,
      scheduledAt: post.scheduledAt,
    });
    expect(wake).toHaveBeenCalledWith('telegram.managed_posts.reconcile_due');
  } finally {
    scheduledTaskWakeNotifier.off('changed', wake);
  }
});

it('can project a replacement caption together with the Bot API schedule', async () => {
  const { convert, cancelScheduledManagedPost, post, writes } = fixture();
  await expect(
    convert({
      convertNativeScheduleToBotApi: true,
      text: 'Replacement caption',
    }),
  ).resolves.toMatchObject({
    text: 'Replacement caption',
    scheduleMode: 'LOCAL',
    scheduledAt: post.scheduledAt,
    publicationSlotId: post.publicationSlotId,
  });
  expect(cancelScheduledManagedPost).toHaveBeenCalledWith(
    'workspace',
    expect.objectContaining({ text: post.text }),
    expect.anything(),
    expect.objectContaining({
      target: { sourceId: 'bot', text: 'Replacement caption' },
    }),
  );
  expect(writes).toHaveLength(2);
});

it('scopes conversion to scheduled organic posts with no pending move', async () => {
  const { convert, prisma, cancelScheduledManagedPost } = fixture();
  prisma.telegramManagedPost.findFirst.mockReset().mockResolvedValue(null);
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

it('persists Rich Message for a single photo with a long native caption', async () => {
  const caption = 'Ж'.repeat(4096);
  const { convert, post, prisma, writes, preparedMedia } = fixture(caption);
  prisma.telegramManagedPost.findFirst
    .mockReset()
    .mockResolvedValueOnce({ ...post, captionLengthMaxUsed: 4096 })
    .mockResolvedValue(null);
  await expect(convert()).resolves.toMatchObject({
    text: caption,
    ...preparedMedia,
    publicationSlotId: post.publicationSlotId,
    scheduledAt: post.scheduledAt,
    publishMode: 'RICH_MESSAGE',
    scheduleMode: 'LOCAL',
  });
  expect(writes[0].data).toMatchObject({
    botApiConversionIntent: {
      sourceId: 'bot',
      publishMode: 'RICH_MESSAGE',
      ...preparedMedia,
    },
  });
});

it.each([501, 250])(
  'keeps the native schedule when %i quotes exceed the Rich Message block limit',
  async (quotes) => {
    const caption = Array.from({ length: quotes }, () => '> Цитата').join(
      '\n\n',
    );
    const {
      convert,
      isCommitted,
      prepareRichPhoto,
      deleteScheduledPost,
      writes,
    } = fixture(caption);
    await expect(convert()).rejects.toThrow('Rich Message formatting limits');
    expect(isCommitted()).toBe(false);
    expect(prepareRichPhoto).not.toHaveBeenCalled();
    expect(deleteScheduledPost).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  },
);

it('accepts 500 Rich Message blocks, including the photo and quote paragraphs', async () => {
  const body = Array.from({ length: 249 }, () => 'Цитата').join('\n\n');
  const visible = `Вступление\n\n${body}`;
  const caption = `Вступление\n\n${body.replace(/^Цитата/gm, '> Цитата')}`;
  const { convert, deleteScheduledPost } = fixture(caption, visible);
  await expect(convert()).resolves.toMatchObject({
    publishMode: 'RICH_MESSAGE',
    scheduleMode: 'LOCAL',
    text: caption,
  });
  expect(deleteScheduledPost).toHaveBeenCalledTimes(1);
});

it('leaves the native schedule untouched when its Rich Message photo cannot be prepared', async () => {
  const { convert, post, prepareRichPhoto, deleteScheduledPost, writes } =
    fixture('Ж'.repeat(2048));
  prepareRichPhoto.mockRejectedValue(new Error('Photo could not be prepared'));
  await expect(convert()).rejects.toThrow('Photo could not be prepared');
  expect(prepareRichPhoto).toHaveBeenCalledWith({
    kind: 'PHOTO',
    url: post.imageUrls[0],
  });
  expect(deleteScheduledPost).not.toHaveBeenCalled();
  expect(writes).toEqual([]);
});

it.each([
  { imageUrls: ['https://example.com/a.jpg', 'https://example.com/b.jpg'] },
  {
    mediaItems: [
      { kind: 'VIDEO' as const, url: 'https://example.com/video.mp4' },
    ],
  },
  { telegramScheduledMessageIds: ['17', '18'] },
])(
  'rejects a layout change outside the single-photo case (%j)',
  async (changes) => {
    const { convert, cancelScheduledManagedPost, post, prisma } = fixture();
    prisma.telegramManagedPost.findFirst.mockReset().mockResolvedValue({
      ...post,
      text: 'Ж'.repeat(1025),
      captionLengthMaxUsed: 4096,
      ...changes,
    });
    await expect(convert()).rejects.toThrow('original message layout');
    expect(cancelScheduledManagedPost).not.toHaveBeenCalled();
  },
);

it('does not wake local delivery when cancellation was not acknowledged', async () => {
  const { convert, deleteScheduledPost, writes } = fixture();
  deleteScheduledPost.mockRejectedValue(new Error('Lost acknowledgement'));
  const wake = jest.fn();
  scheduledTaskWakeNotifier.on('changed', wake);
  try {
    await expect(convert()).rejects.toThrow('Lost acknowledgement');
    expect(writes).toHaveLength(1);
    expect(writes[0].data.deliveryClaimOwner).toMatch(/^native-cancel:/);
    expect(wake).not.toHaveBeenCalled();
  } finally {
    scheduledTaskWakeNotifier.off('changed', wake);
  }
});
