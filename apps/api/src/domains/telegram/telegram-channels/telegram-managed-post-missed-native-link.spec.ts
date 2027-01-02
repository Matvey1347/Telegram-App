import { Prisma } from '@prisma/client';
import { createTelegramChannelsTestHarness } from './__fixtures__/telegram-channels.test-harness';

const scheduledAt = new Date('2026-10-23T17:10:00Z');
const postDate = new Date('2026-10-23T18:10:34Z');
const url = 'https://t.me/c/3976683330/8657';

function setup(
  options: {
    missed?: number;
    plans?: number;
    pendingPlacements?: number;
    message?: Record<string, unknown> | null;
    updateError?: unknown;
    holder?: { id: string };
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
  const countPlans = jest.fn().mockResolvedValue(options.plans ?? 0);
  const prisma = {
    crossPromotionPlan: { count: countPlans },
    crossPromotionPendingPlacement: {
      count: jest.fn().mockResolvedValue(options.pendingPlacements ?? 0),
    },
    telegramManagedPost: {
      findFirst: jest
        .fn()
        .mockImplementation(async ({ where }) =>
          where.telegramMessageIds ? (options.holder ?? null) : post,
        ),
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
  return { link, update, count, countPlans, findMessage };
}

describe('linking a missed native schedule to its published message', () => {
  it('refuses a message that another card already holds', async () => {
    const { link, update } = setup({ holder: { id: 'owner' } });

    await expect(link()).rejects.toMatchObject({
      response: { code: 'TELEGRAM_POST_LINK_TAKEN' },
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('marks the post published at the time the message went out', async () => {
    const { link, update, count, countPlans, findMessage } = setup();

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
      text: '[Листівки](https://t.me/+invite) ![💕](tg://emoji?id=1)',
      // An auto-delete timer would remove the message from the channel.
      deleteAfterHours: null,
      deleteAt: null,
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
    expect(countPlans).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace',
        placementPostIds: { array_contains: [{ managedPostId: 'post' }] },
      },
    });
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
    ['a mutual promotion holds the post', { plans: 1 }],
    ['a promotion still waits for the post', { pendingPlacements: 1 }],
    [
      'the message only contains the text of the post',
      {
        message: {
          text: 'Нові листівки 💕 щодня',
          hasMedia: true,
          postDate,
        },
      },
    ],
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
