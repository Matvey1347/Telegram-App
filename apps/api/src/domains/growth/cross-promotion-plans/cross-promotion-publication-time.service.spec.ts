import { BadRequestException } from '@nestjs/common';
import { CROSS_PROMOTION_MOVE_NEEDS_REPLACEMENT } from '@telegram-system/shared';
import { CrossPromotionPublicationTimeService } from './cross-promotion-publication-time.service';

const minute = 60_000;
const hour = 60 * minute;
// One base instant keeps every fixture duration exact.
const base = Date.now();
const iso = (offset: number) => new Date(base + offset).toISOString();

type Post = { status: string; scheduledAt: Date; telegramRemoteStatus: string };
type Run = (tx: unknown) => Promise<unknown>;
type Placement = {
  telegramChannelId: string;
  scheduledAt: string;
  deleteAt?: string | null;
};
type Dto = ReturnType<ReturnType<typeof setup>['withFirstAt']>;

const publication = (id: string, placement: Placement) => ({
  id,
  post: { title: id, text: `${id} text`, imageUrls: [], buttonRows: [] },
  placements: [placement],
});

function setup(
  statuses: { first?: string; second?: string; plan?: string } = {},
) {
  const first = {
    telegramChannelId: 'channel-1',
    scheduledAt: iso(10 * minute),
    deleteAt: iso(10 * minute + 24 * hour),
  };
  const second = {
    telegramChannelId: 'channel-1',
    scheduledAt: iso(5 * hour),
    deleteAt: null,
  };
  const publicationPost = {
    title: 'VP',
    text: '',
    imageUrls: [],
    buttonRows: [],
    publisherPublications: [
      publication('publisher-1', first),
      publication('publisher-2', second),
    ],
  };
  const row: Record<string, unknown> = {
    id: 'plan-1',
    workspaceId: 'workspace-1',
    status: statuses.plan ?? 'SCHEDULED',
    publisherChannelIds: ['channel-1'],
    scheduledAt: new Date(first.scheduledAt),
    nextDueAt: new Date(first.scheduledAt),
    trackingEndsAt: new Date(first.deleteAt),
    lastError: null,
    publicationPost,
    placementPostIds: [
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'post-1',
        publicationId: 'publisher-1',
      },
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'post-2',
        publicationId: 'publisher-2',
      },
    ],
  };
  const posts: Record<string, Post> = {
    'post-1': {
      status: statuses.first ?? 'SCHEDULED',
      scheduledAt: new Date(first.scheduledAt),
      telegramRemoteStatus: 'SCHEDULED',
    },
    'post-2': {
      status: statuses.second ?? 'SCHEDULED',
      scheduledAt: new Date(second.scheduledAt),
      telegramRemoteStatus: 'SCHEDULED',
    },
  };
  const ids = (where: { id: { in: string[] } }) =>
    where.id.in.filter((id) => posts[id]);
  const prisma = {
    $queryRaw: jest.fn(() => Promise.resolve([])),
    $transaction: jest.fn<Promise<unknown>, [Run]>(),
    crossPromotionPlan: {
      findFirst: jest.fn(() => Promise.resolve({ ...row })),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { status: { notIn: string[] } };
          data: Record<string, unknown>;
        }) => {
          if (where.status.notIn.includes(row.status as string))
            return Promise.resolve({ count: 0 });
          Object.assign(row, data);
          return Promise.resolve({ count: 1 });
        },
      ),
    },
    telegramManagedPost: {
      findFirst: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(posts[where.id] ?? null),
      ),
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          ids(where).map((id) => ({
            id,
            telegramChannelId: 'channel-1',
            ...posts[id],
          })),
        ),
      ),
      count: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          ids(where).filter((id) => posts[id].status !== 'PUBLISHED').length,
        ),
      ),
    },
  };
  prisma.$transaction.mockImplementation((run) => run(prisma));
  // Telegram accepts the move: the managed post now carries the new instant.
  const telegram = {
    scheduleManagedPost: jest.fn(
      (
        _user: string,
        _channel: string,
        postId: string,
        dto: { scheduledAt: string },
      ) => {
        posts[postId].scheduledAt = new Date(dto.scheduledAt);
        return Promise.resolve({});
      },
    ),
  };
  const service = new CrossPromotionPublicationTimeService(
    prisma as never,
    {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    } as never,
    {
      shape: jest.fn((_workspaceId: string, value: unknown) =>
        Promise.resolve(value),
      ),
    } as never,
    telegram as never,
  );
  const withFirstAt = (
    offset: number,
    partner?: Placement[],
    secondOffset?: number,
  ) => ({
    kind: 'DIRECT_MUTUAL' as const,
    title: 'VP',
    publisherChannelIds: ['channel-1'],
    partnerChannelIds: [],
    targets: [],
    scheduledAt: first.scheduledAt,
    publicationPost: {
      ...publicationPost,
      ...(partner ? { partnerPlacements: partner } : {}),
      // The client deleteAt is deliberately wrong: the server keeps the duration.
      publisherPublications: [
        publication('publisher-1', {
          ...first,
          scheduledAt: iso(offset),
          deleteAt: iso(offset - hour),
        }),
        publication(
          'publisher-2',
          secondOffset === undefined
            ? second
            : { ...second, scheduledAt: iso(secondOffset) },
        ),
      ],
    },
  });
  return { service, prisma, row, posts, telegram, withFirstAt, first, second };
}

const stored = (row: Record<string, unknown>, index: number) =>
  (
    row.publicationPost as {
      publisherPublications: { placements: Placement[] }[];
    }
  ).publisherPublications[index].placements[0];
const timeOf = (dto: Dto, index = 0) =>
  dto.publicationPost.publisherPublications[index].placements[0].scheduledAt;
const plusDay = (value: string) =>
  new Date(Date.parse(value) + 24 * hour).toISOString();

describe('CrossPromotionPublicationTimeService', () => {
  it('reschedules only the moved publication in Telegram, then records its new time', async () => {
    const { service, row, telegram, withFirstAt, second } = setup();
    const dto = withFirstAt(40 * minute);

    await service.move('user-1', 'plan-1', dto);

    expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(telegram.scheduleManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'post-1',
      { scheduledAt: timeOf(dto) },
    );
    expect(stored(row, 0)).toMatchObject({
      scheduledAt: timeOf(dto),
      deleteAt: plusDay(timeOf(dto)),
    });
    expect(stored(row, 1)).toEqual(second);
    expect(row).toMatchObject({ status: 'SCHEDULED', lastError: null });
    expect((row.scheduledAt as Date).toISOString()).toBe(timeOf(dto));
  });

  it('returns a definite Telegram error and keeps the old time', async () => {
    const { service, row, telegram, withFirstAt, first } = setup();
    telegram.scheduleManagedPost.mockRejectedValueOnce(
      new Error('CHAT_WRITE_FORBIDDEN'),
    );

    await expect(
      service.move('user-1', 'plan-1', withFirstAt(40 * minute)),
    ).rejects.toThrow('CHAT_WRITE_FORBIDDEN');

    expect(stored(row, 0)).toEqual(first);
    expect(row).toMatchObject({
      status: 'SCHEDULED',
      lastError: 'CHAT_WRITE_FORBIDDEN',
    });
  });

  it('mirrors a move Telegram applied before the error was raised', async () => {
    const { service, row, posts, telegram, withFirstAt } = setup();
    const dto = withFirstAt(40 * minute);
    telegram.scheduleManagedPost.mockImplementationOnce(() => {
      posts['post-1'].scheduledAt = new Date(timeOf(dto));
      return Promise.reject(new Error('acknowledgement not persisted'));
    });

    await expect(service.move('user-1', 'plan-1', dto)).rejects.toThrow(
      'acknowledgement not persisted',
    );

    expect(stored(row, 0).scheduledAt).toBe(timeOf(dto));
  });

  it('never auto-deletes before a possibly moved post when the outcome is uncertain', async () => {
    const { service, row, posts, telegram, withFirstAt, first } = setup();
    const dto = withFirstAt(8 * hour);
    telegram.scheduleManagedPost.mockImplementationOnce(() => {
      posts['post-1'].telegramRemoteStatus = 'UNKNOWN';
      return Promise.reject(new Error('response lost'));
    });

    await expect(service.move('user-1', 'plan-1', dto)).rejects.toThrow(
      'response lost',
    );

    expect(stored(row, 0).scheduledAt).toBe(first.scheduledAt);
    expect(stored(row, 0).deleteAt).toBe(plusDay(timeOf(dto)));
    expect(row.lastError).toBe('response lost');
  });

  it('widens auto-delete before Telegram, so a crash after the move cannot delete early', async () => {
    const { service, prisma, row, withFirstAt, first } = setup();
    const dto = withFirstAt(8 * hour);
    prisma.$transaction
      .mockImplementationOnce((run) => run(prisma))
      .mockImplementationOnce(() =>
        Promise.reject(new Error('database connection lost')),
      );

    await expect(service.move('user-1', 'plan-1', dto)).rejects.toThrow(
      'database connection lost',
    );

    expect(stored(row, 0).scheduledAt).toBe(first.scheduledAt);
    expect(stored(row, 0).deleteAt).toBe(plusDay(timeOf(dto)));
  });

  it('records the first slot and reports the second when only the second move fails', async () => {
    const { service, row, telegram, withFirstAt, second } = setup();
    const dto = withFirstAt(40 * minute, undefined, 6 * hour);
    telegram.scheduleManagedPost
      .mockImplementationOnce(
        telegram.scheduleManagedPost.getMockImplementation()!,
      )
      .mockRejectedValueOnce(new Error('FLOOD_WAIT'));

    await expect(service.move('user-1', 'plan-1', dto)).rejects.toThrow(
      'FLOOD_WAIT',
    );

    expect(stored(row, 0).scheduledAt).toBe(timeOf(dto));
    expect(stored(row, 1).scheduledAt).toBe(second.scheduledAt);
    expect(row.lastError).toBe('FLOOD_WAIT');
  });

  it('only corrects the recorded time of an already sent publication', async () => {
    const { service, row, telegram, withFirstAt, first } = setup({
      first: 'PUBLISHED',
      plan: 'COMPLETED',
    });
    const dto = withFirstAt(-2 * hour);

    await service.move('user-1', 'plan-1', dto);

    expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
    expect(stored(row, 0)).toMatchObject({
      scheduledAt: timeOf(dto),
      deleteAt: first.deleteAt,
    });
  });

  it('rejects unsafe moves before any Telegram call', async () => {
    const cases = [
      { state: setup(), offset: 30_000 },
      { state: setup({ first: 'PUBLISHING' }), offset: 40 * minute },
      { state: setup({ first: 'PUBLISHED' }), offset: 40 * minute },
      {
        state: setup(),
        offset: 40 * minute,
        partner: [{ telegramChannelId: 'partner-1', scheduledAt: iso(hour) }],
      },
    ];
    for (const { state, offset, partner } of cases) {
      await expect(
        state.service.move(
          'user-1',
          'plan-1',
          state.withFirstAt(offset, partner),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(state.telegram.scheduleManagedPost).not.toHaveBeenCalled();
    }
  });

  it('asks the editor to schedule a failed publication again', async () => {
    const { service, telegram, withFirstAt } = setup({ first: 'FAILED' });
    await expect(
      service.move('user-1', 'plan-1', withFirstAt(40 * minute)),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: CROSS_PROMOTION_MOVE_NEEDS_REPLACEMENT,
      }) as unknown,
    });
    expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
  });

  it('does nothing when no publication time changed', async () => {
    const { service, row, telegram, withFirstAt } = setup();
    await service.move('user-1', 'plan-1', {
      ...withFirstAt(0),
      publicationPost: row.publicationPost as never,
    });
    expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
  });

  it('refuses a metadata-only save that would change an unsent publication time', async () => {
    const { service, withFirstAt } = setup();
    await expect(
      service.assertNoUnsentTimeChange(
        'user-1',
        'plan-1',
        withFirstAt(40 * minute),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    const sent = setup({ first: 'PUBLISHED' });
    await expect(
      sent.service.assertNoUnsentTimeChange(
        'user-1',
        'plan-1',
        sent.withFirstAt(-hour),
      ),
    ).resolves.toBeUndefined();
  });

  it('finds the post of a placement saved without a publication id', async () => {
    const { service, row, telegram, withFirstAt } = setup();
    row.placementPostIds = [
      { telegramChannelId: 'channel-1', managedPostId: 'post-1' },
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'post-2',
        publicationId: 'publisher-2',
      },
    ];
    const dto = withFirstAt(40 * minute);

    await service.move('user-1', 'plan-1', dto);

    expect(telegram.scheduleManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'post-1',
      { scheduledAt: timeOf(dto) },
    );
  });

  it('moves a legacy plan without a publication list', async () => {
    const { service, row, telegram, withFirstAt, first } = setup();
    row.placementPostIds = [
      { telegramChannelId: 'channel-1', managedPostId: 'post-1' },
    ];
    for (const legacy of [{ publisherPlacements: [first] }, {}]) {
      row.publicationPost = {
        title: 'VP',
        text: '',
        imageUrls: [],
        buttonRows: [],
        ...legacy,
      };
      const dto = withFirstAt(40 * minute);
      dto.publicationPost.publisherPublications =
        dto.publicationPost.publisherPublications.slice(0, 1);
      telegram.scheduleManagedPost.mockClear();

      await service.move('user-1', 'plan-1', dto);

      expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(1);
      expect(
        (row.publicationPost as { publisherPlacements: Placement[] })
          .publisherPlacements[0].scheduledAt,
      ).toBe(timeOf(dto));
      row.scheduledAt = new Date(first.scheduledAt);
    }
  });
});
