import { TelegramManagedPostDeletionService } from './telegram-managed-post-deletion.service';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';

function setup(failSource = false, extra = 0) {
  const rows = [
    { id: 'target', title: 'Target', text: 'Ready', status: 'SCHEDULED' },
    {
      id: 'source',
      title: 'Source',
      text: '[target](tg-post:target)',
      status: 'SCHEDULED',
    },
    ...Array.from({ length: extra }, (_, i) => ({
      id: `other-${i}`,
      title: `Other ${i}`,
      text: 'Ready',
      status: 'SCHEDULED',
    })),
  ].map((post) => ({
    ...post,
    groupId: null,
    scheduledAt: new Date('2100-01-01T10:00:00Z'),
    telegramScheduledMessageIds: [],
    telegramMessageIds: [],
    telegramChannel: {},
  }));
  const order: string[] = [];
  const findMany = jest.fn(({ where }: { where: { OR?: unknown } }) =>
    Promise.resolve(
      where.OR
        ? rows.filter((row) => row.text.includes('tg-post:'))
        : [...rows],
    ),
  );
  const remove = jest.fn(({ where }: { where: { id: string } }) => {
    order.push(where.id);
    if (failSource && where.id === 'source')
      return Promise.reject(new Error('source deletion failed'));
    const index = rows.findIndex((row) => row.id === where.id);
    if (index < 0) return Promise.reject(new Error('missing'));
    return Promise.resolve(rows.splice(index, 1)[0]);
  });
  const prisma = {
    telegramManagedPost: { findMany, delete: remove },
    telegramManagedPostSendOperation: {
      groupBy: jest.fn().mockResolvedValue([]),
    },
    telegramManagedPostScheduleAdmission: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: (work: (tx: unknown) => unknown) =>
      Promise.resolve(work(prisma)),
  };
  const service = new TelegramManagedPostDeletionService(
    prisma as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    { createManagedPostRevision: jest.fn() } as never,
    { findOne: jest.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { rows, order, findMany, service };
}

it('deletes a selected dependent before its target with one dependency read', async () => {
  const h = setup(false, 20);
  const result = await h.service.deleteManagedPostsBatch('user', 'channel', {
    postIds: h.rows.map((row) => row.id),
  });
  expect(result.results.every((item) => item.success)).toBe(true);
  expect(h.order.indexOf('source')).toBeLessThan(h.order.indexOf('target'));
  expect(h.findMany).toHaveBeenCalledTimes(2);
  const small = setup();
  await small.service.deleteManagedPostsBatch('user', 'channel', {
    postIds: ['target', 'source'],
  });
  expect(small.findMany).toHaveBeenCalledTimes(h.findMany.mock.calls.length);
});

it('keeps the target when the selected dependent cannot be deleted', async () => {
  const h = setup(true);
  const result = await h.service.deleteManagedPostsBatch('user', 'channel', {
    postIds: ['target', 'source'],
  });
  expect(h.rows.map((row) => row.id)).toEqual(
    expect.arrayContaining(['target', 'source']),
  );
  expect(result.results.find((item) => item.postId === 'target')).toMatchObject(
    { success: false },
  );
  expect(h.order).not.toContain('target');
});

function groupSetup(failSource = false) {
  const rows = [
    { id: 'target', title: 'Target', text: 'Ready', status: 'SCHEDULED' },
    {
      id: 'source',
      title: 'Source',
      text: '[target](tg-post:target)',
      status: 'SCHEDULED',
    },
  ].map((post) => ({
    ...post,
    groupId: 'group',
    scheduledAt: new Date('2100-01-01T10:00:00Z'),
    telegramScheduledMessageIds: [],
    sourceId: null,
    updatedAt: new Date(),
  }));
  const order: string[] = [];
  const findMany = jest
    .fn()
    .mockImplementation(() =>
      Promise.resolve(rows.filter((row) => row.text.includes('tg-post:'))),
    );
  const update = jest.fn(
    ({ where, data }: { where: { id: string }; data: { status: string } }) => {
      order.push(where.id);
      const row = rows.find((item) => item.id === where.id)!;
      row.status = data.status;
      return Promise.resolve(row);
    },
  );
  const prisma = {
    telegramManagedPost: { findMany, update },
    postGroup: {
      findFirst: jest
        .fn()
        .mockResolvedValue({
          id: 'group',
          telegramChannelId: 'channel',
          posts: [...rows],
        }),
    },
    $transaction: (work: (tx: unknown) => unknown) =>
      Promise.resolve(work(prisma)),
  };
  const cancel = jest.fn((_workspace: string, post: { id: string }) =>
    failSource && post.id === 'source'
      ? Promise.reject(new Error('source cancellation failed'))
      : Promise.resolve(undefined),
  );
  const service = new TelegramManagedPostGroupBulkService(
    prisma as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    { normalizePostGroupNumbering: () => Promise.resolve() } as never,
    { cancelScheduledManagedPost: cancel } as never,
  );
  return { rows, order, findMany, service };
}

it('returns a selected group dependent to draft before its target', async () => {
  const h = groupSetup();
  const result = await h.service.resetPostGroupToDrafts('user', 'group');
  expect(result.results.every((item) => item.success)).toBe(true);
  expect(h.order).toEqual(['source', 'target']);
  expect(h.findMany).toHaveBeenCalledTimes(1);
});

it('keeps the group target scheduled if the dependent cannot be returned', async () => {
  const h = groupSetup(true);
  const result = await h.service.resetPostGroupToDrafts('user', 'group');
  expect(h.rows.map((row) => row.status)).toEqual(['SCHEDULED', 'SCHEDULED']);
  expect(result.results.find((item) => item.postId === 'target')).toMatchObject(
    { success: false },
  );
  expect(h.order).not.toContain('target');
});
