import { randomUUID } from 'node:crypto';
import { settleNativeCancellation } from './telegram-managed-post-cancellation-outcome';

const own = `native-cancel:${randomUUID()}`;
const scheduledAt = new Date('2030-01-01T12:00:00Z');
const message = {
  id: '812',
  text: 'Ad',
  date: scheduledAt.toISOString(),
  hasMedia: false,
};

type Fixture = {
  post?: object | null;
  queue?: object[];
  history?: { recentPublishedComplete: boolean; recentPublished: object[] };
  readFails?: boolean;
};

function setup({
  post = {},
  queue = [],
  history = { recentPublishedComplete: true, recentPublished: [] },
  readFails = false,
}: Fixture = {}) {
  const row = post && {
    id: 'post',
    workspaceId: 'w',
    telegramChannelId: 'c',
    sourceId: 'account',
    text: 'Ad',
    imageUrls: [],
    mediaItems: null,
    scheduledAt,
    createdAt: new Date(0),
    updatedAt: new Date(),
    telegramScheduledMessageIds: ['812'],
    botApiConversionIntent: null,
    deliveryClaimOwner: own,
    telegramChannel: {},
    ...post,
  };
  const updateMany = jest.fn((args: { data: object }) => {
    Object.assign(row!, args.data);
    return Promise.resolve({ count: 1 });
  });
  const deps = {
    prisma: {
      telegramManagedPost: {
        findFirst: () => Promise.resolve(row && { ...row }),
        updateMany,
      },
    },
    mtprotoClient: {
      getScheduledHistory: () =>
        readFails
          ? Promise.reject(new Error('offline'))
          : Promise.resolve(queue),
      getManagedPostMessages: () => Promise.resolve(history),
    },
    access: {
      connectedAccount: () => Promise.resolve({}),
      accountCredentials: () => ({}),
      mtprotoChannelReference: () => ({}),
    },
  };
  return {
    row,
    updateMany,
    settle: (claim?: string) =>
      settleNativeCancellation(deps as never, 'w', 'post', claim),
  };
}

describe('settleNativeCancellation', () => {
  it('lifts the fence when the exact message is still queued', async () => {
    const f = setup({ queue: [message] });
    await expect(f.settle(own)).resolves.toBe('STANDS');
    expect(f.row).toMatchObject({ deliveryClaimOwner: null });
  });

  it('acknowledges the removal when neither the queue nor the history has it', async () => {
    const f = setup();
    await expect(f.settle(own)).resolves.toBe('REMOVED');
    expect(f.row).toMatchObject({
      deliveryClaimOwner: own.replace('cancel:', 'cancel-acked:'),
    });
  });

  it.each([
    ['the queue cannot be read', { readFails: true }],
    [
      'the message moved to another time',
      { queue: [{ ...message, date: '2030-01-02T12:00:00Z' }] },
    ],
    ['a copy is queued', { queue: [{ ...message, id: '900' }] }],
    [
      'the history is incomplete',
      { history: { recentPublishedComplete: false, recentPublished: [] } },
    ],
    [
      'the post may be out',
      {
        history: { recentPublishedComplete: true, recentPublished: [message] },
      },
    ],
  ])('keeps the fence when %s', async (_name, telegram) => {
    const f = setup(telegram);
    await expect(f.settle(own)).resolves.toBe('UNKNOWN');
    expect(f.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['is about to go out', 2_000],
    ['has just come', -1_000],
    ['passed five minutes ago', -5 * 60_000],
  ])(
    'does not take an absent message for removed when its time %s',
    async (_name, leftMs) => {
      // Telegram may be sending it: gone from the queue, not in the history yet.
      const f = setup({ post: { scheduledAt: new Date(Date.now() + leftMs) } });
      await expect(f.settle(own)).resolves.toBe('UNKNOWN');
      expect(f.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a claim that may still be running', {}],
    [
      'an operator claim',
      {
        deliveryClaimOwner: `native-cancel:operator:${randomUUID()}`,
        updatedAt: new Date(0),
      },
    ],
    [
      'a conversion claim',
      { botApiConversionIntent: { sourceId: 'bot' }, updatedAt: new Date(0) },
    ],
  ])('does not touch %s', async (_name, post) => {
    const f = setup({ post, queue: [message] });
    await expect(f.settle()).resolves.toBe('UNKNOWN');
    expect(f.updateMany).not.toHaveBeenCalled();
  });

  it('settles an abandoned claim, and needs no Telegram for a clear one', async () => {
    const abandoned = setup({ post: { updatedAt: new Date(0) } });
    await expect(abandoned.settle()).resolves.toBe('REMOVED');
    const readFails = true;
    await expect(setup({ post: null, readFails }).settle()).resolves.toBe(
      'DELETED',
    );
    for (const [deliveryClaimOwner, outcome] of [
      [null, 'STANDS'],
      ['native-cancel-acked:x', 'REMOVED'],
    ])
      await expect(
        setup({ post: { deliveryClaimOwner }, readFails }).settle(),
      ).resolves.toBe(outcome);
  });
});
