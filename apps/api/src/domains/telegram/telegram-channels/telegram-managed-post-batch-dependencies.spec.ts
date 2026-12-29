import { TelegramManagedPostDeletionService } from './telegram-managed-post-deletion.service';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';

function setup(failSource = false, extra = 0, concurrentDependant = false) {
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
    telegramScheduledMessageIds: [] as string[],
    telegramMessageIds: [],
    telegramChannel: {},
  }));
  const order: string[] = [];
  const findMany = jest.fn(
    ({ where }: { where: { OR?: unknown; text?: { contains: string } } }) =>
      Promise.resolve(
        where.OR
          ? concurrentDependant
            ? []
            : rows.filter((row) => row.text.includes('tg-post:'))
          : where.text
            ? rows.filter(
                (row) =>
                  row.status === 'SCHEDULED' &&
                  row.text.includes(where.text!.contains),
              )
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
    telegramManagedPost: {
      findMany,
      delete: remove,
      updateMany: jest.fn(({ where, data }: any) => {
        const row = rows.find((item) => item.id === where.id)!;
        Object.assign(row, data);
        return Promise.resolve({ count: 1 });
      }),
    },
    telegramManagedPostSendOperation: {
      groupBy: jest.fn().mockResolvedValue([]),
    },
    telegramManagedPostScheduleAdmission: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: (work: (tx: unknown) => unknown) =>
      Promise.resolve(work(prisma)),
  };
  const publication = { cancelScheduledManagedPost: jest.fn() };
  const service = new TelegramManagedPostDeletionService(
    prisma as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    { createManagedPostRevision: jest.fn() } as never,
    { findOne: jest.fn() } as never,
    {} as never,
    publication as never,
    {} as never,
  );
  return { rows, order, findMany, service, publication, prisma };
}

it('deletes a selected dependent before its target with one batch read and live rechecks', async () => {
  const h = setup(false, 20);
  const result = await h.service.deleteManagedPostsBatch('user', 'channel', {
    postIds: h.rows.map((row) => row.id),
  });
  expect(result.results.every((item) => item.success)).toBe(true);
  expect(h.order.indexOf('source')).toBeLessThan(h.order.indexOf('target'));
  expect(
    h.findMany.mock.calls.filter(([input]) => input.where.OR),
  ).toHaveLength(1);
  const small = setup();
  await small.service.deleteManagedPostsBatch('user', 'channel', {
    postIds: ['target', 'source'],
  });
  expect(
    small.findMany.mock.calls.filter(([input]) => input.where.OR),
  ).toHaveLength(1);
});

it('rechecks dependants immediately before deletion', async () => {
  const h = setup(false, 0, true);
  const result = await h.service.deleteManagedPostsBatch('user', 'channel', {
    postIds: ['target'],
  });
  expect(result.results[0].success).toBe(false);
  expect(h.order).not.toContain('target');
});

it('keeps a cancelled target as a draft when a dependent appears during cancellation', async () => {
  const h = setup();
  h.rows[0].telegramScheduledMessageIds = ['101'];
  let cancelled = false;
  h.findMany.mockImplementation(async ({ where }: any) =>
    where.OR ? [] : where.text ? (cancelled ? [h.rows[1]] : []) : [...h.rows],
  );
  h.publication.cancelScheduledManagedPost.mockImplementation(async () => {
    cancelled = true;
    return 'native-cancel-acked:fixture';
  });
  const result = await h.service.deleteManagedPostsBatch('user', 'channel', {
    postIds: ['target'],
  });
  expect(result.results[0]).toMatchObject({
    success: false,
    index: 1,
    total: 1,
    newStatus: 'DRAFT',
    message: expect.stringMatching(/^Post 1\/1 returned to draft\./),
    error: expect.stringContaining('Source'),
  });
  expect(h.rows[0].status).toBe('DRAFT');
  expect(h.order).not.toContain('target');
});

it('does not report a draft if the acknowledged cancellation no longer matches the post', async () => {
  const h = setup();
  h.rows[0].telegramScheduledMessageIds = ['101'];
  let cancelled = false;
  h.findMany.mockImplementation(async ({ where }: any) =>
    where.OR ? [] : where.text ? (cancelled ? [h.rows[1]] : []) : [...h.rows],
  );
  h.publication.cancelScheduledManagedPost.mockImplementation(async () => {
    cancelled = true;
    return 'native-cancel-acked:fixture';
  });
  h.prisma.telegramManagedPost.updateMany.mockResolvedValue({ count: 0 });
  const result = await h.service.deleteManagedPostsBatch('user', 'channel', {
    postIds: ['target'],
  });
  expect(result.results[0]).toMatchObject({
    success: false,
    newStatus: 'SCHEDULED',
    error: expect.stringContaining(
      'Telegram cancellation was acknowledged; reconcile the post before retrying.',
    ),
  });
  expect(h.order).not.toContain('target');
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

function groupSetup(failSource = false, concurrentDependant = false) {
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
    .mockImplementation(
      ({ where }: { where: { OR?: unknown; text?: { contains: string } } }) =>
        Promise.resolve(
          where.OR && concurrentDependant
            ? []
            : rows.filter(
                (row) =>
                  row.status === 'SCHEDULED' &&
                  row.text.includes(where.text?.contains ?? 'tg-post:'),
              ),
        ),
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
      findFirst: jest.fn().mockResolvedValue({
        id: 'group',
        telegramChannelId: 'channel',
        posts: [...rows],
      }),
    },
    $transaction: (work: (tx: unknown) => unknown) =>
      Promise.resolve(work(prisma)),
  };
  const cancel = jest.fn(
    (_workspace: string, post: { id: string }): Promise<string | undefined> =>
      failSource && post.id === 'source'
        ? Promise.reject(new Error('source cancellation failed'))
        : Promise.resolve(undefined),
  );
  const service = new TelegramManagedPostGroupBulkService(
    prisma as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    { normalizePostGroupNumbering: () => Promise.resolve() } as never,
    { cancelScheduledManagedPost: cancel } as never,
    { createManagedPostRevision: () => Promise.resolve() } as never,
  );
  return { rows, order, findMany, service, cancel, update };
}

it('returns a selected group dependent to draft before its target', async () => {
  const h = groupSetup();
  const result = await h.service.resetPostGroupToDrafts('user', 'group');
  expect(result.results.every((item) => item.success)).toBe(true);
  expect(h.order).toEqual(['source', 'target']);
  expect(
    h.findMany.mock.calls.filter(([input]) => input.where.OR),
  ).toHaveLength(1);
});

it('rechecks group dependants before cancelling a target', async () => {
  const h = groupSetup(false, true);
  const result = await h.service.resetPostGroupToDrafts('user', 'group');
  expect(result.results.find((item) => item.postId === 'target')).toMatchObject(
    { success: false },
  );
  expect(h.order).not.toContain('target');
});

it('returns a cancelled group target to draft and names a new dependent', async () => {
  const h = groupSetup();
  let cancelled = false;
  h.findMany.mockImplementation(async ({ where }: any) =>
    where.OR ? [] : where.text ? (cancelled ? [h.rows[1]] : []) : [],
  );
  h.cancel.mockImplementation(async (_workspace, post) => {
    if (post.id === 'target') cancelled = true;
    return 'native-cancel-acked:fixture';
  });
  const result = await h.service.resetPostGroupToDrafts('user', 'group');
  expect(result.results.find((item) => item.postId === 'target')).toMatchObject(
    {
      success: false,
      newStatus: 'DRAFT',
      error: expect.stringContaining('Source'),
    },
  );
  expect(h.rows[0].status).toBe('DRAFT');
  expect(h.update).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ id: 'target' }),
      data: expect.objectContaining({
        scheduleMode: null,
        publicationSlotId: null,
      }),
    }),
  );
});

it('asks for reconciliation if a cancelled group target cannot be written as draft', async () => {
  const h = groupSetup();
  h.findMany.mockResolvedValue([]);
  h.cancel.mockResolvedValue('native-cancel-acked:fixture');
  h.update.mockRejectedValue(new Error('ownership changed'));
  const result = await h.service.resetPostGroupToDrafts('user', 'group');
  expect(result.results[0]).toMatchObject({
    success: false,
    newStatus: 'SCHEDULED',
    error: expect.stringContaining('reconcile'),
  });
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
