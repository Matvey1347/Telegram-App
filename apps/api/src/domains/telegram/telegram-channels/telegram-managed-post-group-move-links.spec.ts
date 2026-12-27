import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';

function setup(
  options: {
    external?: boolean;
    failSecond?: boolean;
    failAfterMove?: boolean;
    unexpectedChannel?: boolean;
    failGroupUpdate?: boolean;
    changeFirstBeforeFailure?: boolean;
    editFirstBeforeFailure?: boolean;
    scheduledFirst?: boolean;
    failFirstSchedule?: boolean;
    admissionHeld?: boolean;
    missingTarget?: boolean;
    changeScheduleMode?: boolean;
    localNonBot?: boolean;
    changeBeforeMove?: boolean;
    remoteUnknown?: boolean;
    missingScheduledAt?: boolean;
  } = {},
) {
  const rows = [
    {
      id: 'first',
      title: 'First',
      text: options.missingTarget ? '[missing](tg-post:missing)' : '',
      status: options.scheduledFirst ? 'SCHEDULED' : 'DRAFT',
      telegramChannelId: 'old',
      groupId: 'group',
      scheduledAt:
        options.scheduledFirst && !options.missingScheduledAt
          ? new Date('2027-01-10T12:00:00Z')
          : null,
      scheduleTargetAt: options.missingScheduledAt
        ? new Date('2027-01-10T12:00:00Z')
        : null,
      scheduleMode: options.scheduledFirst ? 'LOCAL' : null,
      botOnlySchedule: Boolean(options.scheduledFirst && !options.localNonBot),
      deliveryClaimOwner: null,
      telegramRemoteStatus: 'NONE',
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    },
    {
      id: 'target',
      title: 'Target',
      text: '',
      status: 'DRAFT',
      telegramChannelId: 'old',
      groupId: 'group',
      scheduledAt: null,
      scheduleTargetAt: null,
      scheduleMode: null as string | null,
      botOnlySchedule: false,
      deliveryClaimOwner: null,
      telegramRemoteStatus: 'NONE',
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    },
  ];
  const findMany = jest.fn().mockImplementation(() => {
    if (options.changeBeforeMove)
      rows[0].updatedAt = new Date('2026-01-02T00:00:00Z');
    return Promise.resolve(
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
  });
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
      ) {
        if (options.changeFirstBeforeFailure)
          rows[0].telegramChannelId = 'third';
        if (options.editFirstBeforeFailure)
          rows[0].updatedAt = new Date('2026-01-02T00:00:00.000Z');
        throw new Error('move failed');
      }
      const row = rows.find((item) => item.id === where.id)!;
      Object.assign(row, data);
      return Promise.resolve(row);
    },
  );
  const prisma = {
    postGroup: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'group',
        telegramChannelId: 'old',
        posts: rows.map(
          ({ id, text, status, scheduledAt, scheduleTargetAt, updatedAt }) => ({
            id,
            text,
            status,
            scheduledAt,
            scheduleTargetAt,
            updatedAt,
          }),
        ),
      }),
      update: jest.fn(() =>
        options.failGroupUpdate
          ? Promise.reject(new Error('group update failed'))
          : Promise.resolve(),
      ),
    },
    telegramChannel: { findFirst: jest.fn().mockResolvedValue({ id: 'new' }) },
    telegramAdSalePlacement: {
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    telegramManagedPostScheduleAdmission: {
      findFirst: jest
        .fn()
        .mockResolvedValue(options.admissionHeld ? { postId: 'first' } : null),
    },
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
  const publishManagedPost = jest.fn(
    (_workspace: string, channel: string, id: string, at: Date) => {
      const row = rows.find((item) => item.id === id)!;
      if (options.failFirstSchedule && id === 'first' && channel === 'new') {
        row.status = 'FAILED';
        if (options.remoteUnknown) row.telegramRemoteStatus = 'UNKNOWN';
        return Promise.reject(new Error('schedule refused'));
      }
      row.status = 'SCHEDULED';
      row.scheduledAt = at;
      if (options.changeScheduleMode && channel === 'new') {
        row.scheduleMode = 'TELEGRAM_NATIVE';
        row.botOnlySchedule = false;
      }
      return Promise.resolve(row);
    },
  );
  const service = new TelegramManagedPostMoveService(
    prisma as never,
    {} as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    {} as never,
    { createManagedPostRevision: jest.fn() } as never,
    { normalizePostGroupNumbering: () => Promise.resolve() } as never,
    {
      cancelScheduledManagedPost: jest.fn().mockResolvedValue(undefined),
      publishManagedPost,
    } as never,
    {} as never,
  );
  return { rows, update, findMany, service, publishManagedPost };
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

it('rolls back moved posts if changing the group channel fails', async () => {
  const h = setup({ failGroupUpdate: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('group update failed');
  expect(h.rows.map((row) => row.telegramChannelId)).toEqual(['old', 'old']);
});

it('does not overwrite a post changed to another channel during the move', async () => {
  const h = setup({ failSecond: true, changeFirstBeforeFailure: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('first');
  expect(h.rows[0].telegramChannelId).toBe('third');
});

it('does not roll back a post edited after it was moved', async () => {
  const h = setup({ failSecond: true, editFirstBeforeFailure: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('first');
  expect(h.rows[0].telegramChannelId).toBe('new');
});

it('restores a refused move to its original LOCAL bot-only schedule', async () => {
  const h = setup({ scheduledFirst: true, failFirstSchedule: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('schedule refused');
  expect(h.rows[0]).toMatchObject({
    telegramChannelId: 'old',
    status: 'SCHEDULED',
    scheduledAt: new Date('2027-01-10T12:00:00Z'),
    scheduleMode: 'LOCAL',
    botOnlySchedule: true,
  });
});

it('does not reschedule an uncertain Telegram outcome with an admission held', async () => {
  const h = setup({
    scheduledFirst: true,
    failFirstSchedule: true,
    admissionHeld: true,
  });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('first');
  expect(h.publishManagedPost).toHaveBeenCalledTimes(1);
  expect(h.rows[0].telegramChannelId).toBe('new');
});

it('checks outgoing links of scheduled group posts before any move', async () => {
  const h = setup({ scheduledFirst: true, missingTarget: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('missing');
  expect(h.update).not.toHaveBeenCalled();
});

it('does not reschedule an earlier moved post while its admission is held', async () => {
  const h = setup({
    scheduledFirst: true,
    failSecond: true,
    admissionHeld: true,
  });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('first');
  expect(h.publishManagedPost).toHaveBeenCalledTimes(1);
  expect(h.rows[0].telegramChannelId).toBe('new');
});

it('does not silently accept a changed schedule mode during a move', async () => {
  const h = setup({
    scheduledFirst: true,
    localNonBot: true,
    changeScheduleMode: true,
  });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('schedule');
  expect(h.rows[0]).toMatchObject({
    telegramChannelId: 'old',
    status: 'SCHEDULED',
    scheduleMode: 'LOCAL',
    botOnlySchedule: false,
  });
});

it('does not move a group post edited after dependency preflight', async () => {
  const h = setup({ changeBeforeMove: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('first');
  expect(h.update).not.toHaveBeenCalled();
});

it('does not retry a schedule with an unknown Telegram outcome', async () => {
  const h = setup({
    scheduledFirst: true,
    failFirstSchedule: true,
    remoteUnknown: true,
  });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('first');
  expect(h.publishManagedPost).toHaveBeenCalledTimes(1);
  expect(h.rows[0].telegramChannelId).toBe('new');
});

it('does not move a scheduled post without an accepted time', async () => {
  const h = setup({ scheduledFirst: true, missingScheduledAt: true });
  await expect(
    h.service.movePostGroup('user', 'group', {
      targetTelegramChannelId: 'new',
    }),
  ).rejects.toThrow('verified time');
  expect(h.update).not.toHaveBeenCalled();
});
