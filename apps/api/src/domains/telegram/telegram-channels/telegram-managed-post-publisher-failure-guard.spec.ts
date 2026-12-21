import { randomUUID } from 'node:crypto';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';

type PostRow = { status: string; lastError: string | null };

/** In-memory post table honouring `status: { not }` like Prisma updateMany. */
function failureHarness(sendFails: (row: PostRow) => void, concurrent = false) {
  const workspaceId = randomUUID();
  const channel = { id: randomUUID(), telegramChatId: '-100123' };
  const row: PostRow = { status: 'PUBLISHING', lastError: null };
  const post = {
    id: randomUUID(),
    workspaceId,
    telegramChannelId: channel.id,
    status: 'PUBLISHING',
    text: 'Hello',
    buttonRows: [],
    telegramMessageIds: [],
    sourceId: randomUUID(),
    imageUrls: [],
    mediaItems: [],
    groupId: null,
  };
  const updateMany = jest.fn(
    (args: {
      where: { status?: { not?: string } };
      data: Partial<PostRow>;
    }) => {
      if (args.where.status?.not === row.status)
        return Promise.resolve({ count: 0 });
      Object.assign(row, args.data);
      return Promise.resolve({ count: 1 });
    },
  );
  const postTable = {
    findFirst: jest.fn().mockResolvedValue(post),
    update: jest.fn().mockImplementation(({ data }) => {
      Object.assign(row, data);
      return Promise.resolve({ ...post, ...row });
    }),
    findUnique: jest
      .fn()
      .mockImplementation(() => Promise.resolve({ ...post, ...row })),
    updateMany,
  };
  const prisma = {
    telegramManagedPost: postTable,
    telegramChannel: { findFirst: jest.fn().mockResolvedValue(channel) },
    $transaction: (work: (tx: { telegramManagedPost: unknown }) => unknown) =>
      work({ telegramManagedPost: postTable }),
  };
  const source = {
    sourceType: 'BOT',
    sourceId: post.sourceId,
    permissions: { canPostMessages: true },
  };
  const transport = jest.fn<Promise<number[]>, []>().mockResolvedValue([123]);
  let releaseFailure!: () => void;
  const failureGate = new Promise<void>((resolve) => {
    releaseFailure = resolve;
  });
  const sendOperation = jest.fn().mockImplementation(async () => {
    if (concurrent && sendOperation.mock.calls.length === 1) return transport();
    if (concurrent) await failureGate;
    sendFails(row);
    throw new Error('Telegram send failed');
  });
  const normalize = jest.fn();
  const publisher = new TelegramManagedPostPublisherService(
    prisma as never,
    { forPost: () => sendOperation } as never,
    {} as never,
    { sourcesForChannel: jest.fn().mockResolvedValue([source]) } as never,
    { call: jest.fn(), editMessageReplyMarkup: jest.fn() } as never,
    {
      refreshSystemBotPublishingAccess: jest.fn(),
      botTokenForSource: jest.fn().mockResolvedValue('test-token'),
      botChatId: () => channel.telegramChatId,
      mtprotoChannelReference: () => channel,
      isCapabilityStale: () => false,
      telegramMessageUrlsForPost: () => [],
    } as never,
    {
      resolveInternalPostLinksForPublish: () => Promise.resolve(post.text),
      renderManagedPostText: () => ({
        textHtmlParts: ['Hello'],
        publishMode: 'TEXT_ONLY',
      }),
    } as never,
    { createManagedPostRevision: jest.fn() } as never,
    { normalizePostGroupNumbering: normalize } as never,
    { persistImageUrls: () => Promise.resolve([]) } as never,
    {
      restoreCustomEmojiAfterBotDelivery: jest
        .fn()
        .mockResolvedValue(undefined),
    } as never,
    {} as never,
  );
  return {
    publisher,
    row,
    post,
    workspaceId,
    channel,
    updateMany,
    sendOperation,
    transport,
    releaseFailure,
  };
}

describe('publisher failure record vs a parallel publication', () => {
  it('does not overwrite PUBLISHED written by a parallel call', async () => {
    const h = failureHarness((row) => {
      row.status = 'PUBLISHED';
    });
    await expect(
      h.publisher.publishManagedPost(h.workspaceId, h.channel.id, h.post.id),
    ).rejects.toThrow('Telegram send failed');
    expect(h.row.status).toBe('PUBLISHED');
    expect(h.row.lastError).toBeNull();
  });

  it('keeps the successful parallel publication when the other call fails late', async () => {
    const h = failureHarness(() => undefined, true);
    const first = h.publisher.publishManagedPost(
      h.workspaceId,
      h.channel.id,
      h.post.id,
    );
    const second = h.publisher.publishManagedPost(
      h.workspaceId,
      h.channel.id,
      h.post.id,
    );
    const failed = expect(second).rejects.toThrow('Telegram send failed');
    await first;
    expect(h.row.status).toBe('PUBLISHED');
    h.releaseFailure();
    await failed;
    expect(h.row.status).toBe('PUBLISHED');
    expect(h.row.lastError).toBeNull();
    expect(h.transport).toHaveBeenCalledTimes(1);
  });

  it('still records FAILED when nothing published the post', async () => {
    const h = failureHarness(() => undefined);
    await expect(
      h.publisher.publishManagedPost(h.workspaceId, h.channel.id, h.post.id),
    ).rejects.toThrow('Telegram send failed');
    expect(h.row.status).toBe('FAILED');
    expect(h.row.lastError).toBe('Telegram send failed');
  });
});
