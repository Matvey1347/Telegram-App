import { TelegramManagedPostStatus } from '@prisma/client';
import { TelegramManagedPostQueryService } from './telegram-managed-post-query.service';

const telegramPost = {
  id: 'synced-1',
  telegramMessageId: '42',
  text: 'Synced text',
  formattedText: '<b>Synced text</b>',
  hasMedia: false,
  mediaKind: null,
  postDate: new Date('2026-08-20T10:00:00.000Z'),
  viewsCount: 1_000,
  forwardsCount: 20,
  reactionsCount: 100,
  commentsCount: 10,
  manualOwnViews: 0,
  manualOwnReactions: 0,
  reactions: { '👍': 100 },
  createdAt: new Date('2026-08-20T10:00:00.000Z'),
  updatedAt: new Date('2026-08-20T11:00:00.000Z'),
};

function setup(
  managedPosts: Record<string, unknown>[],
  telegramPosts: Record<string, unknown>[] = [telegramPost],
) {
  const prisma = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
    telegramAiPostingAutopilotRun: { findMany: jest.fn().mockResolvedValue([]) },
    telegramAiPostingAutopilotStage: { findFirst: jest.fn().mockResolvedValue(null) },
    aiOperation: { findMany: jest.fn().mockResolvedValue([]) },
    telegramManagedPost: {
      findMany: jest
        .fn()
        .mockImplementation((args?: { skip?: number; take?: number }) => {
          const skip = args?.skip ?? 0;
          return Promise.resolve(
            managedPosts.slice(
              skip,
              skip + (args?.take ?? managedPosts.length),
            ),
          );
        }),
      findFirst: jest.fn(),
      count: jest.fn().mockResolvedValue(managedPosts.length),
    },
    telegramPost: { findMany: jest.fn().mockResolvedValue(telegramPosts) },
    workspaceMember: { findFirst: jest.fn() },
  };
  const presentation = {
    attachManagedPostIcons: jest
      .fn()
      .mockImplementation((posts: unknown[]) => Promise.resolve(posts)),
  };
  const syntheticRead = {
    count: jest
      .fn()
      .mockResolvedValue(managedPosts.length ? 0 : telegramPosts.length),
    findPage: jest
      .fn()
      .mockResolvedValue(managedPosts.length ? [] : telegramPosts),
    findOne: jest.fn(),
  };
  const service = new TelegramManagedPostQueryService(
    prisma as never,
    {
      workspace: jest.fn().mockResolvedValue('workspace-1'),
    } as never,
    {
      findOne: jest.fn().mockResolvedValue({
        id: 'channel-1',
        username: 'example_channel',
        telegramChatId: '123',
        currentSubscribersCount: 2_000,
        ownViewsPerPost: 0,
        ownReactionsPerPost: 0,
        assignedMember: {
          id: 'member-1',
          role: 'admin',
          telegramUsername: null,
          avatarIconId: null,
          avatarIcon: null,
          user: { id: 'user-1', name: 'Owner' },
        },
      }),
    } as never,
    presentation as never,
    syntheticRead as never,
  );
  return { service, prisma, syntheticRead };
}

describe('TelegramManagedPostQueryService unified read model', () => {
  it('takes the time zone of a sale of the same workspace and channel only', async () => {
    const post = (id: string, adSalePlacements: unknown[]) => ({
      id,
      workspaceId: 'workspace-1',
      telegramMessageIds: [],
      telegramMessageUrls: [],
      adSalePlacements,
    });
    const own = {
      timezone: 'Europe/Kyiv',
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
    };
    const foreign = {
      ...own,
      timezone: 'Asia/Tokyo',
      workspaceId: 'workspace-2',
    };
    const moved = {
      ...own,
      timezone: 'Asia/Seoul',
      telegramChannelId: 'channel-2',
    };
    const { service } = setup([
      post('own', [foreign, moved, own]),
      post('foreign', [foreign, moved]),
    ]);
    const posts = await service.managedPosts('user-1', 'channel-1', {
      all: true,
    });
    expect(posts).toMatchObject({
      items: [
        { id: 'own', scheduleTimezone: 'Europe/Kyiv' },
        { id: 'foreign', scheduleTimezone: null },
      ],
    });
  });

  it('only reads generated posts listed in the scoped autopilot report', async () => {
    const { service, prisma, syntheticRead } = setup([]);
    prisma.telegramAiPostingAutopilotRun.findMany.mockResolvedValue([
      { id: 'report', summary: { reportPostIds: ['report-draft'] } },
    ]);
    await service.managedPosts('user-1', 'channel-1', { all: true, autopilotRunId: 'report' });

    expect(prisma.telegramAiPostingAutopilotRun.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', telegramChannelId: 'channel-1', id: 'report' },
      select: { id: true, summary: true },
    });
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: { in: ['report-draft'] },
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
      },
    }));
    expect(syntheticRead.count).not.toHaveBeenCalled();
  });

  it.each([null, { generated: 1 }])('resolves a known report without recorded post IDs (%p)', async (summary) => {
    const { service, prisma } = setup([]);
    prisma.telegramAiPostingAutopilotRun.findMany.mockResolvedValue([{ id: 'report', summary }]);
    prisma.aiOperation.findMany.mockResolvedValue([{ aiPostingManagedPostId: 'result' }]);

    await service.managedPosts('user-1', 'channel-1', { all: true, autopilotRunId: 'report' });

    expect(prisma.aiOperation.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        aiPostingChannelId: 'channel-1',
        aiPostingAutopilotRunId: { in: ['report'] },
        aiPostingManagedPostId: { not: null },
      },
      select: { aiPostingManagedPostId: true },
      distinct: ['aiPostingManagedPostId'],
    });
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ['result'] }, workspaceId: 'workspace-1', telegramChannelId: 'channel-1' },
    }));
  });

  it('reads the posts of every run a combined report adds up, not only the linked one', async () => {
    const { service, prisma } = setup([]);
    prisma.telegramAiPostingAutopilotStage.findFirst.mockResolvedValue({ metadata: { sendId: 'send-1' } });
    prisma.telegramAiPostingAutopilotRun.findMany.mockResolvedValue([
      { id: 'held', summary: { reportPostIds: ['held-1', 'held-2'] } },
      // A run killed by a redeploy stored no summary: its posts come from the ledger.
      { id: 'killed', summary: null },
      { id: 'report', summary: { reportPostIds: [] } },
    ]);
    prisma.aiOperation.findMany.mockResolvedValue([{ aiPostingManagedPostId: 'killed-1' }]);

    await service.managedPosts('user-1', 'channel-1', { all: true, autopilotRunId: 'report' });

    expect(prisma.telegramAiPostingAutopilotStage.findFirst).toHaveBeenCalledWith({
      where: {
        runId: 'report',
        stage: { in: ['REPORT', 'SHARED_BATCH_REPORT'] },
        run: { workspaceId: 'workspace-1', telegramChannelId: 'channel-1' },
      },
      select: { metadata: true },
    });
    expect(prisma.telegramAiPostingAutopilotRun.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
        stages: { some: { stage: { in: ['REPORT', 'SHARED_BATCH_REPORT'] }, metadata: { path: ['sendId'], equals: 'send-1' } } },
      },
      select: { id: true, summary: true },
    });
    expect(prisma.aiOperation.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ aiPostingAutopilotRunId: { in: ['killed'] } }),
    }));
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: { in: ['held-1', 'held-2', 'killed-1'] },
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
      },
    }));
  });

  it.each([[[]], [[{ id: 'report', summary: { generated: 26 } }]]])(
    'does not fall back to channel posts for an unavailable report (%p)',
    async (runs) => {
      const { service, prisma, syntheticRead } = setup([]);
      prisma.telegramAiPostingAutopilotRun.findMany.mockResolvedValue(runs);
      const result = await service.managedPosts('user-1', 'channel-1', { all: true, autopilotRunId: 'report' });
      expect(result.items).toEqual([]);
      expect(prisma.telegramManagedPost.findMany).not.toHaveBeenCalled();
      expect(syntheticRead.count).not.toHaveBeenCalled();
    },
  );

  it('marks saved AI generations and legacy edited AI drafts without exposing generation records', async () => {
    const common = {
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
      telegramMessageIds: [],
      telegramMessageUrls: [],
      assignedMember: null,
      group: null,
    };
    const { service } = setup([
      { ...common, id: 'generated', aiPostingGeneration: { id: 'run' } },
      { ...common, id: 'legacy-edited', aiPostingApprovedWithoutEdits: false },
      {
        ...common,
        id: 'classified-manual',
        aiPostingSphereId: 'topic',
        aiPostingRubricId: 'rubric',
      },
    ]);
    const { items } = await service.managedPosts('user-1', 'channel-1', {
      all: true,
    });
    expect(items.map(({ id, aiGenerated }) => [id, aiGenerated])).toEqual([
      ['generated', true],
      ['legacy-edited', true],
      ['classified-manual', false],
    ]);
    expect(items.every((item) => !('aiPostingGeneration' in item))).toBe(true);
  });

  it('enriches a managed post matched through its Telegram URL without duplicating it', async () => {
    const { service, prisma } = setup([
      {
        id: 'managed-1',
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
        telegramMessageIds: [],
        telegramMessageUrls: ['https://t.me/example_channel/42'],
        assignedMember: null,
        group: null,
      },
    ]);

    const result = await service.managedPosts('user-1', 'channel-1');

    expect(result.pagination.totalItems).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        id: 'managed-1',
        readOnlyTelegramPost: false,
        primaryTelegramMessageUrl: 'https://t.me/example_channel/42',
        engagementMetrics: [
          expect.objectContaining({ telegramPostId: 'synced-1', err: 50 }),
        ],
      }),
    );
    const telegramPostCalls = prisma.telegramPost.findMany.mock
      .calls as unknown as Array<
      [{ where: unknown; select: Record<string, boolean> }]
    >;
    const telegramPostRead = telegramPostCalls[0]?.[0];
    expect(telegramPostRead?.where).toEqual({
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
      telegramMessageId: { in: ['42'] },
    });
    expect(telegramPostRead?.select).not.toHaveProperty('rawMessage');
  });

  it('appends unmatched synchronized posts as safely distinguishable read-only records', async () => {
    const { service } = setup(
      [],
      [
        {
          ...telegramPost,
          hasMedia: true,
          mediaKind: 'MessageMediaDocument',
          imageUrls: ['https://cdn.test/video.mp4'],
        },
      ],
    );
    const result = await service.managedPosts('user-1', 'channel-1');

    expect(result.items[0]).toEqual(
      expect.objectContaining({
        id: 'telegram-post:synced-1',
        telegramPostId: 'synced-1',
        readOnlyTelegramPost: true,
        status: 'PUBLISHED',
        text: 'Synced text',
        formattedText: '<b>Synced text</b>',
        primaryTelegramMessageUrl: 'https://t.me/example_channel/42',
        telegramMessageIds: ['42'],
        imageUrls: [],
        mediaItems: [{ kind: 'VIDEO', url: 'https://cdn.test/video.mp4' }],
        engagementMetrics: [
          expect.objectContaining({ viewsCount: 1_000, reactionRate: 10 }),
        ],
      }),
    );
  });

  it('propagates TelegramPost read failures and never retries them as schema repair', async () => {
    const { service, prisma } = setup([
      {
        id: 'managed-1',
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
        telegramMessageIds: ['42'],
        telegramMessageUrls: [],
        assignedMember: null,
        group: null,
      },
    ]);
    prisma.telegramPost.findMany.mockRejectedValueOnce(
      new Error('database unavailable'),
    );

    await expect(service.managedPosts('user-1', 'channel-1')).rejects.toThrow(
      'database unavailable',
    );
    expect(prisma.telegramPost.findMany).toHaveBeenCalledTimes(1);
  });

  it('bounds collection reads and pushes status filters into Prisma', async () => {
    const managedPosts = Array.from({ length: 100 }, (_, index) => ({
      id: `managed-${index}`,
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
      telegramMessageIds: [],
      telegramMessageUrls: [],
      assignedMember: null,
      group: null,
    }));
    const { service, prisma } = setup(managedPosts, []);

    const result = await service.managedPosts('user-1', 'channel-1', {
      page: 2,
      pageSize: 25,
      status: [TelegramManagedPostStatus.DRAFT],
    });

    expect(result.items).toHaveLength(25);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 25,
        take: 25,
        where: expect.objectContaining({ status: { in: ['DRAFT'] } }),
      }),
    );
  });

  it('returns every managed post without pagination when all is requested', async () => {
    const managedPosts = Array.from({ length: 140 }, (_, index) => ({
      id: `managed-${index}`,
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
      telegramMessageIds: [],
      telegramMessageUrls: [],
      assignedMember: null,
      group: null,
    }));
    const { service, prisma } = setup(managedPosts, []);

    const result = await service.managedPosts('user-1', 'channel-1', {
      all: true,
    });

    expect(result.items).toHaveLength(140);
    expect(result.pagination).toEqual(
      expect.objectContaining({
        page: 1,
        pageSize: 140,
        totalItems: 140,
        totalPages: 1,
        hasNextPage: false,
      }),
    );
    expect(prisma.telegramManagedPost.count).not.toHaveBeenCalled();
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(
      expect.not.objectContaining({
        skip: expect.anything(),
        take: expect.anything(),
      }),
    );
  });

  it('returns editorial labels with the existing list only when assigned drafts are present', async () => {
    const { service, prisma } = setup(
      [
        {
          id: 'editorial-draft',
          workspaceId: 'workspace-1',
          telegramChannelId: 'channel-1',
          telegramMessageIds: [],
          telegramMessageUrls: [],
          status: 'DRAFT',
          aiPostingSphereId: 'sphere',
          aiPostingRubricId: 'rubric',
          assignedMember: null,
        },
      ],
      [],
    );
    const pair = {
      postId: 'editorial-draft',
      sphereId: 'sphere',
      sphereName: 'A sphere',
      rubricId: 'rubric',
      rubricName: 'A rubric',
    };
    prisma.$queryRaw.mockResolvedValue([pair]);
    const result = await service.managedPosts('user-1', 'channel-1', {
      all: true,
    });
    expect(result.editorialPairs).toMatchObject([pair]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw.mock.calls[0].slice(1)).toEqual([
      'workspace-1',
      'channel-1',
      ['editorial-draft'],
    ]);
    await service.managedPosts('user-1', 'channel-1');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('keeps collection GET pure and performs no source work for non-published filters', async () => {
    const { service, prisma, syntheticRead } = setup([], []);

    await service.managedPosts('user-1', 'channel-1', {
      status: [TelegramManagedPostStatus.DRAFT],
    });

    expect(syntheticRead.count).not.toHaveBeenCalled();
    expect(syntheticRead.findPage).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('scopes direct detail reads to the workspace and channel', async () => {
    const { service, prisma } = setup([], []);

    await expect(
      service.managedPost('user-1', 'channel-1', 'post-other-workspace'),
    ).rejects.toThrow('Managed post not found');

    expect(prisma.telegramManagedPost.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'post-other-workspace',
          workspaceId: 'workspace-1',
          telegramChannelId: 'channel-1',
        },
      }),
    );
  });
});
