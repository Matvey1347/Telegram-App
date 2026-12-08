import { BadRequestException } from '@nestjs/common';
import { CrossPromotionPublicationTimeService } from './cross-promotion-publication-time.service';

const minute = 60_000;
const hour = 60 * minute;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

type Post = { status: string; scheduledAt: Date; telegramRemoteStatus: string };
type Placement = {
  telegramChannelId: string;
  scheduledAt: string;
  deleteAt?: string | null;
};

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
    $executeRaw: jest.fn(() => Promise.resolve(1)),
    $transaction: jest.fn((run: (tx: unknown) => Promise<unknown>) =>
      run(prisma),
    ),
    crossPromotionPlan: {
      findFirst: jest.fn(() => Promise.resolve({ ...row })),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        Object.assign(row, data);
        return Promise.resolve(row);
      }),
    },
    telegramManagedPost: {
      findFirst: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(posts[where.id] ?? null),
      ),
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          ids(where).map((id) => ({
            id,
            status: posts[id].status,
            telegramChannelId: 'channel-1',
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
  const withFirstAt = (offset: number, partner?: Placement[]) => ({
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
        publication('publisher-2', second),
      ],
    },
  });
  return { service, row, posts, telegram, withFirstAt, first, second };
}

const stored = (row: Record<string, unknown>, index: number) =>
  (
    row.publicationPost as {
      publisherPublications: { placements: Placement[] }[];
    }
  ).publisherPublications[index].placements[0];
const firstTime = (dto: {
  publicationPost: { publisherPublications: { placements: Placement[] }[] };
}) => dto.publicationPost.publisherPublications[0].placements[0].scheduledAt;

describe('CrossPromotionPublicationTimeService', () => {
  it('reschedules only the moved publication in Telegram, then records its new time', async () => {
    const { service, row, telegram, withFirstAt, second } = setup();
    const dto = withFirstAt(40 * minute);
    const newAt = firstTime(dto);

    await service.move('user-1', 'plan-1', dto);

    expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(telegram.scheduleManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'post-1',
      { scheduledAt: newAt },
    );
    expect(stored(row, 0)).toMatchObject({
      scheduledAt: newAt,
      deleteAt: new Date(Date.parse(newAt) + 24 * hour).toISOString(),
    });
    expect(stored(row, 1)).toEqual(second);
    expect(row).toMatchObject({ status: 'SCHEDULED', lastError: null });
    expect((row.scheduledAt as Date).toISOString()).toBe(newAt);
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
      posts['post-1'].scheduledAt = new Date(firstTime(dto));
      return Promise.reject(new Error('acknowledgement not persisted'));
    });

    await expect(service.move('user-1', 'plan-1', dto)).rejects.toThrow(
      'acknowledgement not persisted',
    );

    expect(stored(row, 0).scheduledAt).toBe(firstTime(dto));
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
    expect(Date.parse(stored(row, 0).deleteAt!)).toBe(
      Date.parse(firstTime(dto)) + 24 * hour,
    );
    expect(row.lastError).toBe('response lost');
  });

  it('only corrects the recorded time of an already sent publication', async () => {
    const { service, row, telegram, withFirstAt } = setup({
      first: 'PUBLISHED',
      plan: 'COMPLETED',
    });
    const dto = withFirstAt(-2 * hour);

    await service.move('user-1', 'plan-1', dto);

    expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
    expect(stored(row, 0).scheduledAt).toBe(firstTime(dto));
  });

  it('rejects unsafe moves before any Telegram call', async () => {
    const cases = [
      { state: setup(), offset: -minute },
      { state: setup({ first: 'PUBLISHING' }), offset: 40 * minute },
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

  it('moves a legacy plan whose single publication has no stored id', async () => {
    const { service, row, telegram, withFirstAt, first } = setup();
    row.publicationPost = {
      title: 'VP',
      text: '',
      imageUrls: [],
      buttonRows: [],
      publisherPlacements: [first],
    };
    row.placementPostIds = [
      { telegramChannelId: 'channel-1', managedPostId: 'post-1' },
    ];
    const dto = withFirstAt(40 * minute);
    dto.publicationPost.publisherPublications =
      dto.publicationPost.publisherPublications.slice(0, 1);

    await service.move('user-1', 'plan-1', dto);

    expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(
      (row.publicationPost as { publisherPlacements: Placement[] })
        .publisherPlacements[0].scheduledAt,
    ).toBe(firstTime(dto));
  });
});
