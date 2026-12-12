import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { CrossPromotionPublicationTimeMoveService } from './cross-promotion-publication-time-move.service';

const from = new Date('2026-12-20T10:00:00.000Z');
const to = new Date('2026-12-20T12:00:00.000Z');
const later = '2026-12-21T10:00:00.000Z';

function setup(status = 'SCHEDULED') {
  const row = {
    id: 'plan-1',
    status,
    updatedAt: new Date('2026-12-12T00:00:00.000Z'),
    placementPostIds: [
      {
        publicationId: 'pub-1',
        telegramChannelId: 'ch-a',
        managedPostId: 'post-a',
      },
      {
        publicationId: 'pub-1',
        telegramChannelId: 'ch-b',
        managedPostId: 'post-b',
      },
      {
        publicationId: 'pub-1',
        telegramChannelId: 'ch-c',
        managedPostId: 'post-c',
      },
      {
        publicationId: 'pub-2',
        telegramChannelId: 'ch-a',
        managedPostId: 'post-d',
      },
    ],
    publicationPost: {
      publisherPublications: [
        {
          id: 'pub-1',
          placements: [
            { telegramChannelId: 'ch-a', scheduledAt: from.toISOString() },
            { telegramChannelId: 'ch-b', scheduledAt: from.toISOString() },
            // Another time: not part of this move.
            { telegramChannelId: 'ch-c', scheduledAt: later },
          ],
        },
        {
          id: 'pub-2',
          placements: [
            { telegramChannelId: 'ch-a', scheduledAt: from.toISOString() },
          ],
        },
      ],
    },
  };
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn(() => Promise.resolve(row)),
      findFirstOrThrow: jest.fn(() => Promise.resolve(row)),
      updateMany: jest.fn(
        ({
          data,
        }: {
          data: { publicationPost: typeof row.publicationPost };
        }) => {
          row.publicationPost = data.publicationPost;
          return Promise.resolve({ count: 1 });
        },
      ),
    },
  };
  const workspaces = {
    resolveWorkspaceIdForUser: jest.fn(() => Promise.resolve('ws-test-2')),
  };
  const readService = {
    shape: jest.fn((_: string, plan: typeof row) => Promise.resolve(plan)),
  };
  const moves = {
    request: jest.fn(({ to: target }: { to: Date }) =>
      Promise.resolve({
        state: 'MOVED',
        scheduledAt: target,
        targetAt: target,
        error: null,
        edited: true,
      }),
    ),
  };
  const service = new CrossPromotionPublicationTimeMoveService(
    prisma as never,
    workspaces as never,
    readService as never,
    moves as never,
  );
  const times = () =>
    row.publicationPost.publisherPublications.map((publication) =>
      publication.placements.map((placement) => placement.scheduledAt),
    );
  const move = () => service.move('user-1', 'plan-1', 'pub-1', { from, to });
  return { service, prisma, moves, times, move };
}

describe('CrossPromotionPublicationTimeMoveService', () => {
  beforeEach(() => {
    process.env.MANAGED_POST_MOVES_WORKSPACE_IDS = 'ws-test-2';
  });
  afterEach(() => {
    delete process.env.MANAGED_POST_MOVES_WORKSPACE_IDS;
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['another workspace', 'ws-other'],
    ['malformed', 'ws-test-2, ws-other'],
  ])(
    'refuses every move while the workspace is not allowed (%s)',
    async (_, value) => {
      if (value === undefined)
        delete process.env.MANAGED_POST_MOVES_WORKSPACE_IDS;
      else process.env.MANAGED_POST_MOVES_WORKSPACE_IDS = value;
      const { moves, prisma, move } = setup();

      await expect(move()).rejects.toThrow(ForbiddenException);
      await expect(move()).rejects.toThrow('Moves are not enabled yet');
      expect(prisma.crossPromotionPlan.findFirst).not.toHaveBeenCalled();
      expect(moves.request).not.toHaveBeenCalled();
    },
  );

  it('moves every channel post of the publication at the old time', async () => {
    const { moves, times, move } = setup();

    const result = await move();
    expect(moves.request.mock.calls.map(([call]) => call)).toEqual([
      { workspaceId: 'ws-test-2', postId: 'post-a', from, to },
      { workspaceId: 'ws-test-2', postId: 'post-b', from, to },
    ]);
    expect(result.channels.map((channel) => channel.state)).toEqual([
      'MOVED',
      'MOVED',
    ]);
    // The other channel and the other publication keep their times.
    expect(times()).toEqual([
      [to.toISOString(), to.toISOString(), later],
      [from.toISOString()],
    ]);
  });

  it('reports a channel Telegram refused with a conflict and keeps its time', async () => {
    const { moves, times, move } = setup();
    moves.request.mockImplementationOnce(() =>
      Promise.reject(
        new ConflictException(
          'Telegram did not move the post: CHAT_ADMIN_REQUIRED',
        ),
      ),
    );

    const error: unknown = await move().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      message: 'Telegram did not move the post in 1 of 2 channels.',
      channels: [
        {
          telegramChannelId: 'ch-a',
          state: 'REFUSED',
          error: 'Telegram did not move the post: CHAT_ADMIN_REQUIRED',
        },
        { telegramChannelId: 'ch-b', state: 'MOVED', error: null },
      ],
    });
    expect(times()[0]).toEqual([from.toISOString(), to.toISOString(), later]);
  });

  it('returns a refused time as the caller’s error when nothing moved', async () => {
    const { moves, prisma, move } = setup();
    moves.request.mockRejectedValueOnce(
      new BadRequestException('more than ten minutes ahead'),
    );

    await expect(move()).rejects.toThrow(BadRequestException);
    expect(moves.request).toHaveBeenCalledTimes(1);
    expect(prisma.crossPromotionPlan.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a stale time and a promotion being changed without a request', async () => {
    const stale = setup();
    await expect(
      stale.service.move('user-1', 'plan-1', 'pub-1', {
        from: new Date(later.replace('21', '22')),
        to,
      }),
    ).rejects.toThrow('no longer at this time');

    const changing = setup('RESCHEDULING');
    await expect(changing.move()).rejects.toThrow(ConflictException);
    expect(stale.moves.request).not.toHaveBeenCalled();
    expect(changing.moves.request).not.toHaveBeenCalled();
  });

  it('records the times again after a competing plan edit', async () => {
    const { prisma, times, move } = setup();
    prisma.crossPromotionPlan.updateMany.mockResolvedValueOnce({ count: 0 });

    await move();
    expect(prisma.crossPromotionPlan.updateMany).toHaveBeenCalledTimes(2);
    // Each write is conditional on the plan version it read.
    const [[first]] = prisma.crossPromotionPlan.updateMany.mock
      .calls as unknown as [[{ where: { updatedAt?: Date } }]];
    expect(first.where.updatedAt).toEqual(new Date('2026-12-12T00:00:00.000Z'));
    expect(times()[0]).toEqual([to.toISOString(), to.toISOString(), later]);
  });
});
