import { TelegramManagedPostBulkService } from './telegram-managed-post-bulk.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';

const at = (hour: number, minute = 0) =>
  new Date(Date.UTC(2100, 0, 1, hour, minute));

function setup(failSource = false, extra = 0) {
  const rows = [
    { id: 'target', title: 'Target', text: 'Ready', scheduledAt: at(10) },
    {
      id: 'source',
      title: 'Source',
      text: '[target](tg-post:target)',
      scheduledAt: at(11),
    },
    ...Array.from({ length: extra }, (_, i) => ({
      id: `other-${i}`,
      title: `Other ${i}`,
      text: 'Ready',
      scheduledAt: at(1, i),
    })),
  ].map((row) => ({
    ...row,
    workspaceId: 'workspace',
    telegramChannelId: 'channel',
    origin: 'SYSTEM',
    status: 'SCHEDULED',
    scheduleMode: 'LOCAL',
    botOnlySchedule: true,
    sourceId: 'bot',
    telegramRemoteStatus: 'NONE',
    telegramIdVerificationStatus: 'UNVERIFIED',
    scheduleTargetAt: null,
    scheduleIntentTimes: [],
    telegramScheduledMessageIds: [],
    telegramMessageIds: [],
    telegramMessageUrls: [],
    imageUrls: [],
    mediaItems: [],
    buttonRows: [],
    updatedAt: new Date(),
    telegramChannel: { telegramChatId: '-100123' },
  }));
  const updates: string[] = [];
  const findMany = jest.fn(({ where }: { where: Record<string, any> }) => {
    if (where.id?.in)
      return Promise.resolve(
        rows
          .filter((row) => where.id.in.includes(row.id))
          .map((row) => ({ ...row })),
      );
    if (where.OR?.some((part: { text?: unknown }) => part.text))
      return Promise.resolve(
        rows
          .filter(
            (row) =>
              row.status === 'SCHEDULED' && row.text.includes('tg-post:'),
          )
          .map((row) => ({ ...row })),
      );
    if (where.text?.contains)
      return Promise.resolve(
        rows
          .filter(
            (row) =>
              row.status === 'SCHEDULED' &&
              row.id !== where.id?.not &&
              row.text.includes(where.text.contains),
          )
          .map((row) => ({ ...row })),
      );
    return Promise.resolve([]);
  });
  const findFirst = jest.fn(({ where }: { where: { id: string } }) =>
    Promise.resolve({ ...rows.find((row) => row.id === where.id)! }),
  );
  const prisma = {
    telegramManagedPost: {
      findMany,
      findFirst,
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(rows.find((row) => row.id === where.id)),
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          updates.push(where.id);
          const row = rows.find((item) => item.id === where.id)!;
          Object.assign(row, data);
          return Promise.resolve({ ...row });
        },
      ),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({ id: 'channel' }),
    },
    telegramManagedPostScheduleAdmission: {
      create: jest.fn(({ data }: { data: { postId: string } }) =>
        failSource && data.postId === 'source'
          ? Promise.reject(new Error('source refused'))
          : Promise.resolve({}),
      ),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: (work: (tx: unknown) => unknown) =>
      Promise.resolve(work(prisma)),
  };
  const presentation = new TelegramManagedPostPresentationService(
    new TelegramManagedPostIdentityService(prisma as never),
  );
  const publisher = new TelegramManagedPostPublisherService(
    prisma as never,
    {} as never,
    {} as never,
    {
      sourcesForChannel: () =>
        Promise.resolve([
          {
            sourceId: 'bot',
            sourceType: 'BOT',
            permissions: { canPostMessages: true, canDeleteMessages: true },
          },
        ]),
    } as never,
    {} as never,
    {
      isProductionDeliveryRuntime: () => true,
      botTokenForSource: () => Promise.resolve('test-token'),
    } as never,
    presentation,
    { createManagedPostRevision: jest.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const publication = new TelegramManagedPostPublicationService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    publisher,
  );
  const service = new TelegramManagedPostBulkService(
    prisma as never,
    { info: jest.fn() } as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    {} as never,
    { findOne: () => Promise.resolve({}) } as never,
    {} as never,
    publication,
  );
  const items = [
    { postId: 'target', scheduledAt: at(12).toISOString() },
    { postId: 'source', scheduledAt: at(13).toISOString() },
    ...Array.from({ length: extra }, (_, i) => ({
      postId: `other-${i}`,
      scheduledAt: at(15, i).toISOString(),
    })),
  ];
  return { rows, updates, findMany, service, items, prisma, publication };
}

it('rejects a group schedule when its target remains a draft', async () => {
  const h = setup();
  Object.assign(h.rows[0], { status: 'DRAFT', scheduledAt: null });
  Object.assign(h.rows[1], { status: 'DRAFT', scheduledAt: null });
  const prisma = {
    ...h.prisma,
    postGroup: {
      findFirst: jest.fn().mockResolvedValue({
        telegramChannelId: 'channel',
        posts: [h.rows[1]],
      }),
    },
  };
  const service = new TelegramManagedPostGroupBulkService(
    prisma as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    { normalizePostGroupNumbering: () => Promise.resolve() } as never,
    h.publication,
  );
  const result = await service.schedulePostGroupSequence('user', 'group', {
    startDate: '2100-01-01',
    time: '13:00',
    intervalDays: 1,
  } as never);
  expect(result.results[0]).toMatchObject({
    success: false,
    error: expect.stringContaining('Target'),
  });
  expect(h.updates).toEqual([]);
});

it('schedules a group target before its dependent through the real publisher', async () => {
  const h = setup();
  for (const row of h.rows)
    Object.assign(row, { status: 'DRAFT', scheduledAt: null });
  const prisma = {
    ...h.prisma,
    postGroup: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ telegramChannelId: 'channel', posts: h.rows }),
    },
  };
  const service = new TelegramManagedPostGroupBulkService(
    prisma as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    { normalizePostGroupNumbering: () => Promise.resolve() } as never,
    h.publication,
  );
  const result = await service.schedulePostGroupSequence('user', 'group', {
    startDate: '2100-01-01',
    time: '13:00',
    intervalDays: 1,
  } as never);
  expect(result.results.every((item) => item.success)).toBe(true);
  expect(h.updates).toEqual(['target', 'source']);
});

it('moves a dependent first and validates both requested times through the real publisher', async () => {
  const h = setup();
  const result = await h.service.scheduleManagedPostsBatch('user', 'channel', {
    items: h.items,
  });
  expect(result.results.every((item) => item.success)).toBe(true);
  expect(h.updates).toEqual(['source', 'target']);
  expect(h.rows.find((row) => row.id === 'target')?.scheduledAt).toEqual(
    at(12),
  );
  expect(h.rows.find((row) => row.id === 'source')?.scheduledAt).toEqual(
    at(13),
  );
});

it('rechecks the target immediately before scheduling a dependent', async () => {
  const h = setup();
  const original = h.findMany.getMockImplementation()!;
  let targetReads = 0;
  h.findMany.mockImplementation((input) => {
    if (
      input.where.id?.in?.length === 1 &&
      input.where.id.in[0] === 'target' &&
      ++targetReads === 2
    )
      h.rows[0].status = 'DRAFT';
    return original(input);
  });
  const result = await h.service.scheduleManagedPostsBatch('user', 'channel', {
    items: [h.items[1]],
  });
  expect(result.results[0].success).toBe(false);
  expect(h.updates).not.toContain('source');
});

it('rejects a post that links to itself without changing its schedule', async () => {
  const h = setup();
  h.rows[0].text = '[self](tg-post:target)';
  const result = await h.service.scheduleManagedPostsBatch('user', 'channel', {
    items: [h.items[0]],
  });
  expect(result.results[0].success).toBe(false);
  expect(h.updates).not.toContain('target');
});

it('rejects both sides of a dependency cycle without changing either schedule', async () => {
  const h = setup();
  h.rows[0].text = '[source](tg-post:source)';
  const result = await h.service.scheduleManagedPostsBatch('user', 'channel', {
    items: h.items,
  });
  expect(result.results.every((item) => !item.success)).toBe(true);
  expect(h.updates).toEqual([]);
});

it('keeps the target at its old time if the dependent fails', async () => {
  const h = setup(true);
  await h.service.scheduleManagedPostsBatch('user', 'channel', {
    items: h.items,
  });
  expect(h.rows.find((row) => row.id === 'target')?.scheduledAt).toEqual(
    at(10),
  );
  expect(h.updates).not.toContain('target');
});

it('moves the target first when a linked pair moves earlier', async () => {
  const h = setup();
  const items = [
    { postId: 'target', scheduledAt: at(9).toISOString() },
    { postId: 'source', scheduledAt: at(9, 30).toISOString() },
  ];
  const result = await h.service.scheduleManagedPostsBatch('user', 'channel', {
    items,
  });
  expect(result.results.every((item) => item.success)).toBe(true);
  expect(h.updates).toEqual(['target', 'source']);
});

it('schedules a draft target before its dependent using the accepted target state', async () => {
  const h = setup();
  for (const row of h.rows)
    Object.assign(row, {
      status: 'DRAFT',
      scheduledAt: null,
      telegramRemoteStatus: 'BROKEN',
      scheduleMode: null,
      botOnlySchedule: false,
    });
  const result = await h.service.scheduleManagedPostsBatch('user', 'channel', {
    items: h.items,
  });
  expect(result.results.every((item) => item.success)).toBe(true);
  expect(h.updates).toEqual(['target', 'source']);
});

it('does not move the target behind the dependent requested time', async () => {
  const h = setup();
  const items = [
    { postId: 'target', scheduledAt: at(12).toISOString() },
    { postId: 'source', scheduledAt: at(11, 30).toISOString() },
  ];
  const result = await h.service.scheduleManagedPostsBatch('user', 'channel', {
    items,
  });
  expect(result.results.find((item) => item.postId === 'target')).toMatchObject(
    { success: false },
  );
  expect(h.rows.find((row) => row.id === 'target')?.scheduledAt).toEqual(
    at(10),
  );
});

it('uses a bounded number of link reads for a larger batch', async () => {
  const linkReads = (h: ReturnType<typeof setup>) =>
    h.findMany.mock.calls.filter(
      ([{ where }]) =>
        (where.id?.in &&
          where.id.in.includes('target') &&
          where.id.in.length === 1) ||
        where.OR?.some((part: { text?: unknown }) => part.text),
    ).length;
  const small = setup();
  await small.service.scheduleManagedPostsBatch('user', 'channel', {
    items: small.items,
  });
  const large = setup(false, 20);
  await large.service.scheduleManagedPostsBatch('user', 'channel', {
    items: large.items,
  });
  expect(linkReads(small)).toBe(3);
  expect(linkReads(large)).toBe(3);
});
