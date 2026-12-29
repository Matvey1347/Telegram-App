import { Prisma } from '@prisma/client';
import { createTelegramChannelsTestHarness } from './__fixtures__/telegram-channels.test-harness';

const scheduledAt = new Date('2026-10-23T17:10:00Z');
const postDate = new Date('2026-10-23T18:10:34Z');
const url = 'https://t.me/c/3976683330/8657';

function setup(
  options: {
    missed?: number;
    message?: Record<string, unknown> | null;
    updateError?: unknown;
  } = {},
) {
  const post = {
    id: 'post',
    workspaceId: 'workspace',
    telegramChannelId: 'channel',
    status: 'SCHEDULED',
    text: '[Листівки](https://t.me/+invite) ![💕](tg://emoji?id=1)',
    scheduledAt,
    publishedAt: null,
    telegramScheduledMessageIds: ['421'],
    telegramMessageIds: [],
    telegramMessageUrls: [],
    imageUrls: [],
    mediaItems: [],
  };
  const update = options.updateError
    ? jest.fn().mockRejectedValue(options.updateError)
    : jest.fn().mockImplementation(async ({ data }) => ({ ...post, ...data }));
  const count = jest.fn().mockResolvedValue(options.missed ?? 1);
  const findMessage = jest
    .fn()
    .mockResolvedValue(
      options.message === undefined
        ? { text: 'Листівки 💕', hasMedia: true, postDate }
        : options.message,
    );
  const prisma = {
    telegramManagedPost: {
      findFirst: jest.fn().mockResolvedValue(post),
      findUnique: jest.fn().mockResolvedValue(post),
      count,
      update,
    },
    telegramPost: { findFirst: findMessage },
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'channel',
        username: null,
        telegramChatId: '-1003976683330',
      }),
    },
    telegramManagedPostRevision: {
      create: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    $queryRaw: jest
      .fn()
      .mockResolvedValue([{ exists: '"TelegramManagedPostRevision"' }]),
    $transaction: jest
      .fn()
      .mockImplementation(async (callback) => callback(prisma)),
  };
  const service = createTelegramChannelsTestHarness(
    prisma as never,
    {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace'),
    } as never,
    { clearByPrefix: jest.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const link = () =>
    service.setManagedPostTelegramUrl('user', 'channel', 'post', url);
  return { link, update, count, findMessage };
}

describe('linking a missed native schedule to its published message', () => {
  it('marks the post published at the time the message went out', async () => {
    const { link, update, count, findMessage } = setup();

    await link();

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PUBLISHED',
          publishedAt: postDate,
          scheduledAt: null,
          telegramMessageIds: ['8657'],
          telegramScheduledMessageIds: [],
        }),
      }),
    );
    const missed = expect.objectContaining({
      id: 'post',
      status: 'SCHEDULED',
      scheduleMode: 'TELEGRAM_NATIVE',
      telegramRemoteStatus: 'MISSING',
      deliveryClaimOwner: null,
      deliveryAttemptCount: 0,
      sendOperations: { none: {} },
      adSalePlacements: {
        none: { workspaceId: 'workspace', telegramChannelId: 'channel' },
      },
      mutualPromotionDelivery: { is: null },
    });
    // The same conditions hold again when the row is written.
    expect(count).toHaveBeenCalledWith({ where: missed });
    expect(update.mock.calls[0][0].where).toEqual(missed);
    expect(findMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace',
          telegramChannelId: 'channel',
          telegramMessageId: '8657',
        },
      }),
    );
  });

  it.each([
    ['the post is not a missed native schedule', { missed: 0 }],
    ['the channel history has no such message', { message: null }],
    [
      'the message has another text',
      { message: { text: 'Інший пост', hasMedia: true, postDate } },
    ],
    [
      'the message went out far from the slot',
      {
        message: {
          text: 'Листівки 💕',
          hasMedia: true,
          postDate: new Date('2026-10-24T17:10:00Z'),
        },
      },
    ],
  ])('stays scheduled when %s', async (_case, options) => {
    const { link, update } = setup(options);

    await expect(link()).rejects.toThrow(
      'Cancel or publish the scheduled Telegram post',
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('reports a conflict when the post changed before the write', async () => {
    const { link } = setup({
      updateError: new Prisma.PrismaClientKnownRequestError('gone', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    });

    await expect(link()).rejects.toMatchObject({ status: 409 });
  });
});
