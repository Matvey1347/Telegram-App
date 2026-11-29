import { TelegramCrmEmojiCache } from './telegram-crm-emoji-cache.service';

type AssetRow = { workspaceId: string; documentId: string; payload: Buffer };

const createdAt = new Date('2026-11-01');
const meta = (documentId: string) => ({
  entities: [{ type: 'customEmoji', documentId }],
});
const asset = {
  type: 'unicode' as const,
  value: '👀',
  telegramCustomEmojiId: '123',
};

function fixture() {
  const prisma = {
    telegramCrmEmojiAsset: {
      findMany: jest.fn().mockResolvedValue([]),
      createMany: jest
        .fn<
          Promise<{ count: number }>,
          [{ data: AssetRow[]; skipDuplicates: boolean }]
        >()
        .mockResolvedValue({ count: 1 }),
    },
    $queryRaw: jest
      .fn<
        Promise<unknown[]>,
        [TemplateStringsArray, string, string, unknown, number]
      >()
      .mockResolvedValue([]),
    telegramCrmAccountSyncState: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  return { prisma, cache: new TelegramCrmEmojiCache(prisma as never) };
}

it('persists one workspace-scoped, compressed copy and reads it after a new service instance', async () => {
  const { prisma, cache } = fixture();
  await cache.store('workspace-one', { '123': asset });
  const { data, skipDuplicates } =
    prisma.telegramCrmEmojiAsset.createMany.mock.calls[0][0];
  expect(skipDuplicates).toBe(true);
  expect(data).toMatchObject([
    { workspaceId: 'workspace-one', documentId: '123' },
  ]);
  prisma.telegramCrmEmojiAsset.findMany.mockImplementation(
    ({ where }: { where: { workspaceId: string } }) =>
      Promise.resolve(
        data.filter(({ workspaceId }) => workspaceId === where.workspaceId),
      ),
  );
  const restarted = new TelegramCrmEmojiCache(prisma as never);
  expect(await restarted.read('workspace-one', ['123'])).toEqual({
    '123': asset,
  });
  expect(await restarted.read('workspace-two', ['123'])).toEqual({});
});

it('warms stored Premium entities across chats, checkpoints only completed work, and skips cached documents', async () => {
  const { prisma, cache } = fixture();
  prisma.$queryRaw.mockResolvedValue([
    { id: 'next-a', createdAt, contentMetadata: meta('456') },
    { id: 'next-b', createdAt, contentMetadata: meta('123') },
    { id: 'next-c', createdAt, contentMetadata: meta('123') },
  ]);
  prisma.telegramCrmEmojiAsset.findMany.mockResolvedValue([
    { documentId: '456' },
  ]);
  const getReactionAssets = jest
    .fn()
    .mockRejectedValueOnce(new Error('Telegram unavailable'))
    .mockResolvedValue({ '123': asset });
  const cursor = { id: 'previous', createdAt };
  await expect(
    cache.warm('workspace-one', 'account-one', cursor, {
      getReactionAssets,
    } as never),
  ).rejects.toThrow('Telegram unavailable');
  expect(prisma.telegramCrmAccountSyncState.updateMany).not.toHaveBeenCalled();
  await cache.warm('workspace-one', 'account-one', cursor, {
    getReactionAssets,
  } as never);
  expect(getReactionAssets).toHaveBeenNthCalledWith(2, ['123']);
  expect(prisma.telegramCrmAccountSyncState.updateMany).toHaveBeenCalledWith({
    where: {
      workspaceId: 'workspace-one',
      mtprotoAccountId: 'account-one',
      emojiBackfillMessageId: 'previous',
    },
    data: {
      emojiBackfillMessageId: 'next-c',
      emojiBackfillCreatedAt: createdAt,
    },
  });
  expect(prisma.$queryRaw).toHaveBeenCalledWith(
    expect.any(Array),
    'workspace-one',
    'account-one',
    expect.objectContaining({ values: [createdAt, 'previous'] }),
    400,
  );
  expect(prisma.$queryRaw.mock.calls[0][0].join('')).toContain(
    '"deletedAt" IS NULL',
  );
});

it('does not write or invoke Telegram after reaching the end of stored history', async () => {
  const { prisma, cache } = fixture();
  const getReactionAssets = jest.fn();
  await cache.warm('workspace-one', 'account-one', { id: 'end', createdAt }, {
    getReactionAssets,
  } as never);
  expect(getReactionAssets).not.toHaveBeenCalled();
  expect(prisma.telegramCrmAccountSyncState.updateMany).not.toHaveBeenCalled();
});
