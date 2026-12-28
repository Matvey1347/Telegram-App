import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';

describe('TelegramManagedPostReconciliationService local delivery', () => {
  it('does not let a stalled identity check block the next local delivery wake', async () => {
    const identity = {
      reconcilePendingWorkspaces: jest.fn(() => new Promise(() => undefined)),
    };
    const prisma = {
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const access = {
      isProductionDeliveryRuntime: jest.fn().mockReturnValue(true),
    };
    const publication = { publishManagedPost: jest.fn() };
    const service = new TelegramManagedPostReconciliationService(
      prisma as never,
      {} as never,
      identity as never,
      {} as never,
      access as never,
      {} as never,
      {} as never,
      publication as never,
      {} as never,
    );
    jest
      .spyOn(
        service as unknown as {
          deleteDueManagedPosts: () => Promise<{
            considered: number;
            deleted: number;
            failed: number;
          }>;
        },
        'deleteDueManagedPosts',
      )
      .mockResolvedValue({ considered: 0, deleted: 0, failed: 0 });

    await expect(
      service.reconcileAllDueManagedPosts({ identityTimeoutMs: 0 }),
    ).resolves.toEqual(
      expect.objectContaining({
        checked: 0,
        verified: 0,
        missing: 0,
        localDelivery: { considered: 0, published: 0, failed: 0 },
      }),
    );
  });

  it('dispatches due channels without awaiting their Telegram send', async () => {
    const posts = [
      { id: 'a', workspaceId: 'w', telegramChannelId: 'slow' },
      { id: 'b', workspaceId: 'w', telegramChannelId: 'fast' },
    ];
    const prisma = {
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue(posts) },
    };
    const dispatcher = { dispatch: jest.fn().mockResolvedValue(true) };
    const service = new TelegramManagedPostReconciliationService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      { isProductionDeliveryRuntime: () => true } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      dispatcher as never,
    );
    await expect(
      service.publishDueLocallyScheduledManagedPosts(),
    ).resolves.toEqual({ considered: 2, published: 2, failed: 0 });
    expect(dispatcher.dispatch.mock.calls.map(([post]) => post.id)).toEqual([
      'a',
      'b',
    ]);
    expect(
      prisma.telegramManagedPost.findMany.mock.calls[0][0].where.OR,
    ).toContainEqual(
      expect.objectContaining({
        status: 'SCHEDULED',
        mutualPromotionDelivery: { is: null },
      }),
    );
  });

  it('does not let a local runtime consume the production delivery queue', async () => {
    const prisma = { telegramManagedPost: { findMany: jest.fn() } };
    const access = {
      isProductionDeliveryRuntime: jest.fn().mockReturnValue(false),
    };
    const publication = { publishManagedPost: jest.fn() };
    const service = new TelegramManagedPostReconciliationService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      access as never,
      {} as never,
      {} as never,
      publication as never,
      {} as never,
    );

    await expect(
      service.publishDueLocallyScheduledManagedPosts(),
    ).resolves.toEqual({ considered: 0, published: 0, failed: 0 });
    expect(prisma.telegramManagedPost.findMany).not.toHaveBeenCalled();
    expect(publication.publishManagedPost).not.toHaveBeenCalled();
  });
});

describe('TelegramManagedPostReconciliationService remote identity window', () => {
  it('loads published history from the earliest scheduled post and checks scheduled ids as published ids', async () => {
    const scheduledAt = new Date('2026-09-14T19:15:00.000Z');
    let loadedRecent: Array<{ id: string }> = [];
    const identity = {
      reconcile: jest.fn().mockImplementation(async (params) => {
        const loaded = await params.loadRemote('channel-1', [
          {
            status: 'SCHEDULED',
            origin: 'TELEGRAM',
            scheduledAt,
            telegramMessageIds: [],
            telegramScheduledMessageIds: ['4290'],
            telegramChannel: {},
          },
        ]);
        loadedRecent = loaded.recentPublished;
        return { checked: 1, verified: 1, missing: 0 };
      }),
    };
    const mtproto = {
      getManagedPostMessages: jest.fn().mockResolvedValue({
        published: [],
        recentPublished: [],
        scheduled: [],
      }),
    };
    const access = {
      connectedAccount: jest.fn().mockResolvedValue({}),
      accountCredentials: jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
      mtprotoChannelReference: jest.fn().mockReturnValue({}),
    };
    const service = new TelegramManagedPostReconciliationService(
      {
        telegramPost: {
          findMany: jest.fn().mockResolvedValue([
            {
              telegramMessageId: '8503',
              text: 'Published post',
              formattedText: 'Published post',
              postDate: scheduledAt,
              hasMedia: true,
              rawMessage: null,
            },
          ]),
        },
      } as never,
      mtproto as never,
      identity as never,
      {} as never,
      access as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.reconcileManagedPostIdentities({
      workspaceId: 'workspace-1',
    });

    expect(mtproto.getManagedPostMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        publishedMessageIds: ['4290'],
        scheduledMessageIds: ['4290'],
        recentPublishedFrom: new Date('2026-09-13T19:15:00.000Z'),
        recentPublishedUntil: new Date('2026-09-15T19:15:00.000Z'),
      }),
    );
    expect(loadedRecent).toEqual([
      expect.objectContaining({ id: '8503', text: 'Published post' }),
    ]);
  });
});

describe('TelegramManagedPostReconciliationService sender queue', () => {
  it('reads the queue with the account that scheduled the post', async () => {
    const queue = [{ id: '41' }];
    const identity = {
      reconcile: jest
        .fn()
        .mockImplementation((params) =>
          params.loadSenderQueue({ id: 'channel-1' }, 'sender'),
        ),
    };
    const mtproto = { getScheduledHistory: jest.fn().mockResolvedValue(queue) };
    const access = {
      connectedAccount: jest.fn().mockResolvedValue({ id: 'sender' }),
      accountCredentials: jest.fn().mockReturnValue({}),
      mtprotoChannelReference: jest.fn().mockReturnValue({}),
    };
    const service = new TelegramManagedPostReconciliationService(
      {} as never,
      mtproto as never,
      identity as never,
      {} as never,
      access as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.reconcileManagedPostIdentities({ workspaceId: 'workspace-1' }),
    ).resolves.toBe(queue);
    expect(access.connectedAccount).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      'sender',
    );
    expect(mtproto.getScheduledHistory).toHaveBeenCalledWith(
      expect.objectContaining({ requirePostingAccess: true }),
    );
  });
});

describe('TelegramManagedPostReconciliationService automatic deletion', () => {
  it('writes a missing deadline only for the removal time it was counted from', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const service = new TelegramManagedPostReconciliationService(
      {
        telegramManagedPost: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([
              {
                id: 'post-a',
                publishedAt: new Date('2026-03-01T09:00:00.000Z'),
                deleteAfterHours: 24,
              },
            ])
            .mockResolvedValueOnce([]),
          updateMany,
        },
      } as never,
      ...(Array.from({ length: 8 }, () => ({})) as [
        never,
        never,
        never,
        never,
        never,
        never,
        never,
        never,
      ]),
    );
    await (service as any).deleteDueManagedPosts();
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'post-a',
        status: 'PUBLISHED',
        deleteAt: null,
        deleteAfterHours: 24,
      },
      data: { deleteAt: new Date('2026-03-02T09:00:00.000Z') },
    });
  });

  it('deletes due published posts only within their own workspace', async () => {
    const prisma = {
      telegramManagedPost: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            { id: 'post-a', workspaceId: 'workspace-a' },
            { id: 'post-b', workspaceId: 'workspace-b' },
          ]),
        updateMany: jest.fn(),
      },
    };
    const deletion = {
      deletePublishedManagedPosts: jest
        .fn()
        .mockResolvedValueOnce({ deleted: 1, failed: 0 })
        .mockResolvedValueOnce({ deleted: 0, failed: 1 }),
    };
    const service = new TelegramManagedPostReconciliationService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      deletion as never,
    );

    await expect((service as any).deleteDueManagedPosts()).resolves.toEqual({
      considered: 2,
      deleted: 1,
      failed: 1,
    });
    expect(deletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'workspace-a',
      managedPostIds: ['post-a'],
      dueAt: expect.any(Date),
    });
    expect(deletion.deletePublishedManagedPosts).toHaveBeenCalledWith({
      workspaceId: 'workspace-b',
      managedPostIds: ['post-b'],
      dueAt: expect.any(Date),
    });
  });
});

describe('TelegramManagedPostReconciliationService schedule moves', () => {
  it('converges due moves before the identity checks, and clears published intents after them', async () => {
    const order: string[] = [];
    const identity = {
      reconcilePendingWorkspaces: jest.fn(() => {
        order.push('identity');
        return Promise.resolve({ checked: 0, verified: 0, missing: 0 });
      }),
    };
    const moves = {
      convergeDue: jest.fn(() => {
        order.push('moves');
        return Promise.resolve(2);
      }),
      clearPublished: jest.fn(() => {
        order.push('clear');
        return Promise.resolve(1);
      }),
    };
    const prisma = {
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new TelegramManagedPostReconciliationService(
      prisma as never,
      {} as never,
      identity as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      moves as never,
    );

    await expect(service.reconcileAllDueManagedPosts()).resolves.toMatchObject({
      moves: 2,
      clearedIntents: 1,
    });
    expect(order).toEqual(['moves', 'identity', 'clear']);
  });
});
