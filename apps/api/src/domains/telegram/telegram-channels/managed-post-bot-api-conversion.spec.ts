import { createHash, randomUUID } from 'node:crypto';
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
      count: jest.fn().mockResolvedValue(1),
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
  const readQueue = jest.fn(async () => [
    {
      id: '17',
      date: post.scheduledAt.toISOString(),
      hasMedia: true,
      mediaKind: 'MessageMediaPhoto',
      text: queueText,
      cancellationIdentity: 'photo-and-entities',
    },
  ]);
  const deleteScheduledPost = jest.fn(
    async ({
      beforeDelete,
      verifyBeforeDelete,
    }: {
      beforeDelete?: () => Promise<void>;
      verifyBeforeDelete?: (
        queue: Awaited<ReturnType<typeof readQueue>>,
      ) => void;
    }) => {
      await beforeDelete?.();
      if (verifyBeforeDelete) verifyBeforeDelete(await readQueue());
    },
  );
  const service = createTelegramChannelsTestHarness(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {
      deleteScheduledPost,
      getScheduledHistory: readQueue,
    } as never,
    sources as never,
    {} as never,
  );
  const checkBotPublishingAccess = jest.fn().mockResolvedValue(true);
  const cancelScheduledManagedPost = jest.fn(
    service['cancelScheduledManagedPost'],
  );
  service['workspace'] = jest.fn().mockResolvedValue('workspace');
  const connectedAccount = jest.fn().mockResolvedValue({ id: 'account' });
  service['connectedAccount'] = connectedAccount;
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
    readQueue,
    connectedAccount,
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
    expect(writes[0].data.deliveryClaimOwner).toMatch(/^native-cancel:/);
    expect(writes[0].data.botApiConversionIntent).toEqual({ sourceId: 'bot' });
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

it('does not delete a native schedule if its conversion recovery identity is unavailable', async () => {
  const { convert, readQueue, deleteScheduledPost, isCommitted } = fixture();
  const [message] = await readQueue();
  readQueue.mockResolvedValueOnce([{ ...message, mediaKind: 'MessageMediaWebPage', cancellationIdentity: undefined as never }]);
  await expect(convert()).rejects.toThrow('identity could not be verified');
  expect(deleteScheduledPost).not.toHaveBeenCalled();
  expect(isCommitted()).toBe(false);
});

it('preserves conversion of existing document schedules without a recovery identity', async () => {
  const { convert, readQueue, deleteScheduledPost } = fixture();
  const [message] = await readQueue();
  readQueue.mockResolvedValueOnce([{ ...message, mediaKind: 'MessageMediaDocument', cancellationIdentity: undefined as never }]);
  await expect(convert()).resolves.toMatchObject({ scheduleMode: 'LOCAL' });
  expect(deleteScheduledPost).toHaveBeenCalled();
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
  deleteScheduledPost.mockImplementationOnce(async ({ beforeDelete }) => {
    await beforeDelete?.();
    throw new Error('Lost acknowledgement');
  });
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

it('clears a fresh claim when the isolated Telegram session could not be opened', async () => {
  const { convert, deleteScheduledPost, writes, isCommitted } = fixture();
  deleteScheduledPost.mockRejectedValueOnce(
    new Error('Telegram session unavailable'),
  );
  await expect(convert()).rejects.toThrow('Telegram session unavailable');
  expect(writes).toHaveLength(2);
  expect(writes[1].where.deliveryClaimOwner).toBe(
    writes[0].data.deliveryClaimOwner,
  );
  expect(writes[1].data.deliveryClaimOwner).toBeNull();
  expect(isCommitted()).toBe(false);
});

describe('explicit conversion recovery', () => {
  function pendingConversion(scheduledAt?: Date, liveOrLegacy = false) {
    const test = fixture();
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(['account', '123', ['photo-and-entities']]))
      .digest('hex');
    const claimOwner = liveOrLegacy
      ? 'native-cancel:previous'
      : `native-cancel:rejected:${randomUUID()}:${fingerprint}`;
    test.prisma.telegramManagedPost.findFirst
      .mockReset()
      .mockResolvedValueOnce({
        ...test.post,
        ...(scheduledAt && { scheduledAt }),
        deliveryClaimOwner: claimOwner,
        botApiConversionIntent: { sourceId: 'bot', text: 'Prepared caption' },
      } as typeof test.post)
      .mockResolvedValue(null);
    return {
      ...test,
      claimOwner,
      recover: () => test.convert({ recoverNativeScheduleToBotApi: true }),
    };
  }

  it('converts from the saved intent under a new fence after checking the original sender', async () => {
    const {
      recover,
      post,
      writes,
      claimOwner,
      connectedAccount,
      deleteScheduledPost,
    } = pendingConversion();
    await expect(recover()).resolves.toMatchObject({
      text: 'Prepared caption',
      sourceId: 'bot',
      scheduleMode: 'LOCAL',
      scheduledAt: post.scheduledAt,
      publicationSlotId: post.publicationSlotId,
    });
    expect(connectedAccount).toHaveBeenCalledWith(
      'workspace',
      'channel',
      'account',
    );
    expect(deleteScheduledPost.mock.calls[0][0]).toMatchObject({
      channel: { telegramChatId: '123' },
      messageIds: ['17'],
    });
    expect(writes[0].where.deliveryClaimOwner).toBe(claimOwner);
    expect(writes[0].data.deliveryClaimOwner).not.toBe(claimOwner);
    expect(writes[1].where.deliveryClaimOwner).toBe(
      writes[0].data.deliveryClaimOwner,
    );
  });

  it('keeps the previous claim when an original ID is absent', async () => {
    const { recover, readQueue, deleteScheduledPost, writes } =
      pendingConversion();
    readQueue.mockResolvedValue([]);
    await expect(recover()).rejects.toMatchObject({ status: 409 });
    expect(deleteScheduledPost).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it('keeps an active or legacy claim without a completed Telegram reply fenced', async () => {
    const { recover, readQueue, deleteScheduledPost, writes } =
      pendingConversion(undefined, true);
    await expect(recover()).rejects.toMatchObject({ status: 409 });
    expect(readQueue).not.toHaveBeenCalled();
    expect(deleteScheduledPost).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it('requires the saved photo and entities even when the visible caption is unchanged', async () => {
    const { recover, post, readQueue, deleteScheduledPost, writes } =
      pendingConversion();
    readQueue.mockResolvedValue([
      {
        id: '17',
        date: post.scheduledAt.toISOString(),
        hasMedia: true,
        mediaKind: 'MessageMediaPhoto',
        text: 'Link',
        cancellationIdentity: 'different-photo-or-link',
      },
    ]);
    await expect(recover()).rejects.toMatchObject({ status: 409 });
    expect(deleteScheduledPost).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it('keeps Bot API fenced when Telegram identity changes after recovery acquires the claim', async () => {
    const { recover, post, readQueue, writes, isCommitted } =
      pendingConversion();
    const [original] = await readQueue();
    readQueue
      .mockClear()
      .mockResolvedValueOnce(original ? [original] : [])
      .mockResolvedValueOnce([
        {
          id: '17',
          date: post.scheduledAt.toISOString(),
          hasMedia: true,
          mediaKind: 'MessageMediaPhoto',
          text: 'Link',
          cancellationIdentity: 'edited-link',
        },
      ]);
    await expect(recover()).rejects.toMatchObject({ status: 409 });
    expect(writes).toHaveLength(1);
    expect(isCommitted()).toBe(false);
  });

  it('leaves a past native schedule for publication reconciliation', async () => {
    const { recover, readQueue, deleteScheduledPost, writes } =
      pendingConversion(new Date(Date.now() - 1_000));
    await expect(recover()).rejects.toThrow('publication time has elapsed');
    expect(readQueue).not.toHaveBeenCalled();
    expect(deleteScheduledPost).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it('keeps Bot API delivery fenced when the original claim changes before deletion', async () => {
    const { recover, prisma, isCommitted } = pendingConversion();
    prisma.telegramManagedPost.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(recover()).rejects.toMatchObject({ status: 409 });
    expect(prisma.telegramManagedPost.updateMany).toHaveBeenCalledTimes(1);
    expect(isCommitted()).toBe(false);
  });

  it('cannot project local delivery after losing its fence', async () => {
    const { recover, prisma, isCommitted } = pendingConversion();
    prisma.telegramManagedPost.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(recover()).rejects.toMatchObject({ status: 409 });
    expect(isCommitted()).toBe(false);
  });
});
