import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';

function setup(
  options: {
    external?: boolean;
    failSecond?: boolean;
    failAfterMove?: boolean;
    unexpectedChannel?: boolean;
  } = {},
) {
  const rows = [
    {
      id: 'first',
      title: 'First',
      status: 'DRAFT',
      telegramChannelId: 'old',
      groupId: 'group',
      scheduledAt: null,
      deliveryClaimOwner: null,
    },
    {
      id: 'target',
      title: 'Target',
      status: 'DRAFT',
      telegramChannelId: 'old',
      groupId: 'group',
      scheduledAt: null,
      deliveryClaimOwner: null,
    },
  ];
  const findMany = jest.fn().mockResolvedValue(
    options.external
      ? [
          {
            id: 'external',
            title: 'Outside',
            text: '[target](tg-post:target)',
          },
        ]
      : [],
  );
  const update = jest.fn(
    ({
      where,
      data,
    }: {
      where: { id: string };
      data: { telegramChannelId: string };
    }) => {
      if (
        options.unexpectedChannel &&
        where.id === 'target' &&
        data.telegramChannelId === 'new'
      ) {
        rows.find((item) => item.id === where.id)!.telegramChannelId =
          'unexpected';
        throw new Error('move state changed');
      }
      if (
        options.failSecond &&
        where.id === 'target' &&
        data.telegramChannelId === 'new'
      )
        throw new Error('move failed');
      const row = rows.find((item) => item.id === where.id)!;
      row.telegramChannelId = data.telegramChannelId;
      return Promise.resolve(row);
    },
  );
  const prisma = {
    postGroup: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'group',
        telegramChannelId: 'old',
        posts: rows.map(({ id }) => ({ id })),
      }),
      update: jest.fn(),
    },
    telegramChannel: { findFirst: jest.fn().mockResolvedValue({ id: 'new' }) },
    telegramManagedPost: {
      findMany,
      findFirst: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(rows.find((row) => row.id === where.id)),
      ),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        const row = rows.find((item) => item.id === where.id);
        if (
          options.failAfterMove &&
          row?.id === 'target' &&
          row.telegramChannelId === 'new'
        )
          throw new Error('read after move failed');
        return Promise.resolve(row);
      }),
      update,
    },
    $transaction: (work: (tx: unknown) => unknown) =>
      Promise.resolve().then(() => work(prisma)),
  };
  const service = new TelegramManagedPostMoveService(
    prisma as never,
    {} as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    {} as never,
    { createManagedPostRevision: jest.fn() } as never,
    { normalizePostGroupNumbering: () => Promise.resolve() } as never,
    {} as never,
    {} as never,
  );
  return { rows, update, findMany, service };
}

it('preflights the entire group before moving any post', async () => {
  const h = setup({ external: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('Outside');
  expect(h.update).not.toHaveBeenCalled();
  expect(h.findMany).toHaveBeenCalledTimes(1);
});

it('rolls back earlier group posts if a later move throws', async () => {
  const h = setup({ failSecond: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('move failed');
  expect(h.rows.map((row) => row.telegramChannelId)).toEqual(['old', 'old']);
});

it('rolls back the throwing post too when its write already committed', async () => {
  const h = setup({ failAfterMove: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('read after move failed');
  expect(h.rows.map((row) => row.telegramChannelId)).toEqual(['old', 'old']);
});

it('reports uncertainty if the throwing post is in a third channel', async () => {
  const h = setup({ unexpectedChannel: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('move state could not be verified');
  expect(h.rows[0].telegramChannelId).toBe('old');
});
