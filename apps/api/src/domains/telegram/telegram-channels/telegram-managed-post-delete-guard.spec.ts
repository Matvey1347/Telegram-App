import { ConflictException } from '@nestjs/common';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';

function serviceWith(
  post: Record<string, unknown>,
  cancellation?: unknown,
  admission: unknown = null,
) {
  const prisma = {
    telegramManagedPost: {
      findFirst: jest.fn().mockResolvedValue(post),
      findMany: jest.fn().mockResolvedValue([]),
    },
    telegramManagedPostScheduleAdmission: {
      findUnique: jest.fn().mockResolvedValue(admission),
    },
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({ id: 'other-channel' }),
    },
    $transaction: jest.fn(),
  };
  const support = { workspace: jest.fn().mockResolvedValue('ws-1') };
  const service = new TelegramManagedPostMoveService(
    prisma as never,
    {} as never,
    support as never,
    {} as never,
    {} as never,
    {} as never,
    (cancellation ?? {}) as never,
    {} as never,
  );
  return { service, prisma };
}

it('keeps a target that has a scheduled dependent', async () => {
  const { service, prisma } = serviceWith({
    id: 'p1',
    status: 'DRAFT',
    telegramRemoteStatus: 'NONE',
    telegramMessageIds: [],
  });
  prisma.telegramManagedPost.findMany.mockResolvedValueOnce([
    { id: 'p2', title: 'Dependent post', text: '[target](tg-post:p1)' },
  ]);
  await expect(
    service.deleteManagedPostForUser('u1', 'c1', 'p1'),
  ).rejects.toThrow('Dependent post');
  expect(prisma.$transaction).not.toHaveBeenCalled();
});

it('does not query link dependants in the shared background deletion path', async () => {
  const { service, prisma } = serviceWith({
    id: 'p1',
    status: 'DRAFT',
    telegramRemoteStatus: 'NONE',
    telegramMessageIds: [],
  });
  prisma.telegramManagedPost.findMany.mockRejectedValue(
    new Error('guard must not run'),
  );
  prisma.$transaction.mockResolvedValue({ id: 'p1' });
  await expect(service.deleteManagedPost('u1', 'c1', 'p1')).resolves.toEqual({
    id: 'p1',
  });
  expect(prisma.telegramManagedPost.findMany).not.toHaveBeenCalled();
});

it('keeps a scheduled target in its channel while a scheduled post depends on it', async () => {
  const { service, prisma } = serviceWith({
    id: 'p1',
    status: 'SCHEDULED',
    telegramMessageIds: [],
  });
  prisma.telegramManagedPost.findMany.mockResolvedValueOnce([
    { id: 'p2', title: 'Dependent post', text: '[target](tg-post:p1)' },
  ]);
  await expect(
    service.moveManagedPost('u1', 'c1', 'p1', {
      targetTelegramChannelId: 'other-channel',
    }),
  ).rejects.toThrow('Dependent post');
  expect(prisma.$transaction).not.toHaveBeenCalled();
});

describe('deleteManagedPost onlyUnpublished', () => {
  it.each([
    ['published', { status: 'PUBLISHED', telegramMessageIds: ['5'] }],
    ['being sent', { status: 'PUBLISHING', telegramMessageIds: [] }],
    ['with Telegram ids', { status: 'SCHEDULED', telegramMessageIds: ['5'] }],
  ])('refuses a post that is %s and keeps the row', async (_name, fields) => {
    const { service, prisma } = serviceWith({
      id: 'p1',
      telegramRemoteStatus: 'NONE',
      ...fields,
    });
    await expect(
      service.deleteManagedPost('u1', 'c1', 'p1', { onlyUnpublished: true }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

it('deletes only a post that still has the status it was checked with', async () => {
  const { service, prisma } = serviceWith({
    id: 'p1',
    status: 'DRAFT',
    telegramRemoteStatus: 'NONE',
    telegramMessageIds: [],
  });
  const remove = jest.fn().mockResolvedValue({ id: 'p1' });
  prisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) =>
    run({ telegramManagedPost: { delete: remove } }),
  );
  Object.assign(service, {
    telegramManagedPostRevisionStore: { createManagedPostRevision: jest.fn() },
  });
  await service.deleteManagedPost('u1', 'c1', 'p1', { onlyUnpublished: true });
  // A post published after the read no longer matches, so its row stays.
  expect(remove).toHaveBeenCalledTimes(1);
  expect((remove.mock.calls as unknown[][])[0][0]).toMatchObject({
    where: { id: 'p1', status: 'DRAFT', deliveryClaimOwner: null },
  });
});

it('returns a conflict and keeps the post when Telegram cancellation is unconfirmed', async () => {
  const { service, prisma } = serviceWith(
    { id: 'p1', status: 'SCHEDULED', telegramMessageIds: [] },
    {
      cancelScheduledManagedPost: jest
        .fn()
        .mockRejectedValue(new Error('unverified')),
    },
  );
  await expect(
    service.deleteManagedPost('u1', 'c1', 'p1'),
  ).rejects.toBeInstanceOf(ConflictException);
  expect(prisma.$transaction).not.toHaveBeenCalled();
});

describe('deleteManagedPost with a held schedule admission', () => {
  it('returns a 409 with the verify action and keeps the post and admission', async () => {
    const cancelScheduledManagedPost = jest.fn();
    const { service, prisma } = serviceWith(
      {
        id: 'p1',
        status: 'FAILED',
        telegramRemoteStatus: 'UNKNOWN',
        telegramMessageIds: [],
      },
      { cancelScheduledManagedPost },
      { postId: 'p1' },
    );
    const error = await service
      .deleteManagedPost('u1', 'c1', 'p1')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toContain(
      'verify-telegram-id',
    );
    expect(cancelScheduledManagedPost).not.toHaveBeenCalled();
    expect(
      prisma.telegramManagedPostScheduleAdmission.findUnique,
    ).toHaveBeenCalledWith({
      where: { postId: 'p1' },
      select: { postId: true },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

it('does not consult the admission for a scheduled post whose outcome is known', async () => {
  const cancelScheduledManagedPost = jest.fn().mockResolvedValue('claim-1');
  const { service, prisma } = serviceWith(
    {
      id: 'p1',
      status: 'SCHEDULED',
      telegramRemoteStatus: 'NONE',
      telegramMessageIds: [],
    },
    { cancelScheduledManagedPost },
    { postId: 'p1' },
  );
  prisma.$transaction.mockResolvedValue({ id: 'p1' });
  await expect(service.deleteManagedPost('u1', 'c1', 'p1')).resolves.toEqual({
    id: 'p1',
  });
  expect(
    prisma.telegramManagedPostScheduleAdmission.findUnique,
  ).not.toHaveBeenCalled();
  expect(cancelScheduledManagedPost).toHaveBeenCalled();
});

describe('deleteManagedPost of a live VP placement', () => {
  const live = {
    id: 'p1',
    status: 'PUBLISHED',
    telegramRemoteStatus: 'PUBLISHED',
    telegramMessageIds: ['5'],
  };
  const withPlan = (post: Record<string, unknown>, plan: object | null) => {
    const { service, prisma } = serviceWith(post);
    const findMany = jest.fn().mockResolvedValue(
      plan
        ? [
            {
              ...plan,
              placementPostIds: [{ managedPostId: 'p1' }],
            },
          ]
        : [],
    );
    Object.assign(prisma, { crossPromotionPlan: { findMany } });
    prisma.$transaction.mockResolvedValue({ id: 'p1' });
    return { service, prisma, findMany };
  };

  it('refuses with the plan title and keeps the row', async () => {
    const { service, prisma, findMany } = withPlan(live, {
      title: 'Deal',
    });
    await expect(service.deleteManagedPost('u1', 'c1', 'p1')).rejects.toThrow(
      /mutual promotion «Deal»/,
    );
    expect(findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'ws-1',
        status: { in: ['SCHEDULED', 'ACTIVE', 'RESCHEDULING'] },
        OR: [
          { placementPostIds: { array_contains: [{ managedPostId: 'p1' }] } },
        ],
      },
      select: { title: true, placementPostIds: true },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['no plan refers to it', live, null],
    [
      'it was already removed from Telegram',
      { ...live, telegramRemoteStatus: 'AUTO_DELETED' },
      { title: 'Deal' },
    ],
  ])('deletes when %s', async (_name, post, plan) => {
    const { service, prisma } = withPlan(post, plan);
    await service.deleteManagedPost('u1', 'c1', 'p1');
    expect(prisma.$transaction).toHaveBeenCalled();
  });
});
