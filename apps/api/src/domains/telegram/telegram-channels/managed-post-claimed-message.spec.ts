/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/require-await -- in-memory Prisma stub */
import { updateIdentityIfUnchanged } from './managed-post-identity-write';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostRemoteSyncService } from './telegram-managed-post-remote-sync.service';

const TEXT = '[Листівки](https://t.me/+invite)';
const at = (time: string) => new Date(`2026-10-16T${time}Z`);

type Row = ReturnType<typeof card>;
function card(id: string, patch: Record<string, unknown> = {}) {
  return {
    id,
    telegramChannelId: 'channel',
    text: TEXT,
    title: id,
    status: 'SCHEDULED',
    origin: 'SYSTEM',
    scheduleMode: 'TELEGRAM_NATIVE',
    scheduledAt: null as Date | null,
    publishedAt: null as Date | null,
    publishMode: 'TEXT_ONLY',
    imageUrls: [] as string[],
    mediaItems: [],
    telegramLinkSource: 'AUTO',
    telegramRemoteStatus: 'SCHEDULED',
    telegramScheduledMessageIds: [] as string[],
    telegramMessageIds: [] as string[],
    telegramMessageUrls: [] as string[],
    adSalePlacements: [],
    group: null,
    groupId: null,
    ...patch,
  };
}
const published = (id: string, messageId: string, time: string) =>
  card(id, {
    status: 'PUBLISHED',
    publishedAt: at(time),
    telegramRemoteStatus: 'PUBLISHED',
    telegramMessageIds: [messageId],
    telegramMessageUrls: [`https://t.me/c/1/${messageId}`],
  });
const message = (id: string, time: string) => ({
  id,
  text: 'Листівки',
  date: at(time).toISOString(),
  hasMedia: false,
  groupedId: null,
});

/** The queries of the code under test, answered from in-memory rows. */
function store(rows: Row[]) {
  const has = (row: Row, where: any) =>
    where.telegramMessageIds.hasSome.some((id: string) =>
      row.telegramMessageIds.includes(id),
    );
  const posts = {
    findMany: jest.fn(async () => rows.map((row) => ({ ...row }))),
    findFirst: jest.fn(
      async ({ where }: any) =>
        rows.find((row) => row.id !== where.id.not && has(row, where)) ?? null,
    ),
    update: jest.fn(async ({ where, data }: any) =>
      Object.assign(rows.find((row) => row.id === where.id)!, data),
    ),
    updateMany: jest.fn(async ({ where, data }: any) => {
      Object.assign(rows.find((row) => row.id === where.id)!, data);
      return { count: 1 };
    }),
  };
  const prisma: any = {
    telegramManagedPost: posts,
    $transaction: (run: (tx: unknown) => unknown) => run(prisma),
  };
  return prisma;
}

async function sync(rows: Row[], messages: ReturnType<typeof message>[]) {
  const prisma = store(rows);
  const byId = new Map(messages.map((item) => [item.id, item]));
  const service = new TelegramManagedPostRemoteSyncService(
    prisma,
    { info: jest.fn() } as never,
    new TelegramManagedPostIdentityService(prisma),
    { invalidateTelegramChannelReadCache: jest.fn() } as never,
    {
      appendFollowupTextMessageForImagesThenText: (_: unknown, own: unknown) =>
        own,
      normalizedPlainText: (text: string) =>
        text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim(),
      telegramMessageUrlsForPost: (_: unknown, ids: string[]) =>
        ids.map((id) => `https://t.me/c/1/${id}`),
    } as never,
    { createManagedPostRevision: jest.fn() } as never,
    { normalizePostGroupNumbering: jest.fn() } as never,
    {
      load: () =>
        Promise.resolve({
          workspaceId: 'workspace',
          channel: {},
          account: {},
          posts: rows.map((row) => ({ ...row })),
          scheduledSync: {
            revivedScheduled: 0,
            importedScheduled: 0,
            remoteScheduledTotal: 0,
          },
          remote: { published: [], scheduled: [], recentPublished: messages },
          publishedById: byId,
          scheduledById: new Map(),
        }),
    } as never,
  );
  await service.syncManagedPosts('user', 'channel');
  return Object.fromEntries(
    rows.map((row) => [row.id, row.telegramMessageIds]),
  );
}

describe('a Telegram message keeps one owner card (#250)', () => {
  it('does not give a scheduled postcard the message of its published neighbour', async () => {
    const rows = [
      published('owner', '8592', '04:10:08'),
      card('neighbour', { scheduledAt: at('06:10:00') }),
    ];
    expect(await sync(rows, [message('8592', '04:10:08')])).toEqual({
      owner: ['8592'],
      neighbour: [],
    });
    expect(rows[1].status).toBe('SCHEDULED');
  });

  it('does not move a published postcard whose message is gone onto a neighbour', async () => {
    const rows = [
      published('owner', '8592', '04:10:08'),
      published('gone', '8593', '06:10:08'),
    ];
    const ids = await sync(rows, [message('8592', '04:10:08')]);
    expect(ids.owner).toEqual(['8592']);
    expect(ids.gone).not.toContain('8592');
  });

  it('gives one free message to only one card of a pass, the one due at its minute', async () => {
    const rows = [
      card('later', { scheduledAt: at('06:10:00') }),
      card('due', { scheduledAt: at('04:10:00') }),
    ];
    expect(await sync(rows, [message('8592', '04:10:08')])).toEqual({
      later: [],
      due: ['8592'],
    });
  });

  it('keeps a card on the message it already holds', async () => {
    const rows = [
      published('first', '8592', '04:10:08'),
      published('second', '8592', '04:10:08'),
    ];
    expect(await sync(rows, [message('8592', '04:10:08')])).toEqual({
      first: ['8592'],
      second: ['8592'],
    });
  });

  it('refuses the write when another card took the message after the read', async () => {
    const rows = [published('owner', '8592', '04:10:08'), card('late')];
    const prisma = store(rows);
    const take = (telegramMessageIds: string[]) =>
      updateIdentityIfUnchanged(prisma, rows[1] as never, {
        telegramMessageIds,
      });
    expect(await take(['8592'])).toBe(false);
    expect(prisma.telegramManagedPost.updateMany).not.toHaveBeenCalled();
    expect(await take(['8594'])).toBe(true);
  });
});
