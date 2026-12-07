import {
  TelegramChannelDataType,
  TelegramInviteLinkCreatorMatchSource,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  TelegramSourceType,
} from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import {
  createTelegramChannelsTestHarness,
  type TelegramChannelsTestHarness,
} from './__fixtures__/telegram-channels.test-harness';

describe('TelegramChannelsService characterization seams', () => {
  const makeService = (prisma: Record<string, unknown> = {}) =>
    createTelegramChannelsTestHarness(
      prisma as never,
      {} as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

  describe('syncNow sequencing', () => {
    const setupSync = () => {
      const clearByPrefix = jest.fn();
      const updateChannel = jest.fn();
      const service = createTelegramChannelsTestHarness(
        {
          telegramChannel: { update: updateChannel },
        } as never,
        {} as never,
        { clearByPrefix } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      service['workspace'] = jest.fn().mockResolvedValue('workspace');
      service['findOne'] = jest.fn().mockResolvedValue({ id: 'channel' });
      service['resolveSyncSelection'] = jest.fn().mockReturnValue({
        syncIncludePublicInfo: false,
        syncIncludeInviteLinks: true,
        syncIncludeHistoricalPosts: true,
        syncIncludePostMetrics: false,
        syncIncludeOlderPosts: false,
        syncIncludeChannelStats: true,
        syncIncludeManagedPosts: true,
        syncIncludeAudienceSnapshot: false,
      });
      service['syncSelectionHasAnyEnabled'] = jest.fn().mockReturnValue(true);
      service['syncSelectionTotalSteps'] = jest.fn().mockReturnValue(4);
      service['verifiedSyncAccount'] = jest.fn(async (_workspace, _channel, type) => ({ id: String(type) }));
      service['connectedAccount'] = jest
        .fn()
        .mockResolvedValue({ id: 'account' });
      service['postSyncLimitForChannel'] = jest.fn().mockResolvedValue(50);
      return { service, clearByPrefix, updateChannel };
    };

    it('does not label an explicitly unsuccessful or skipped stats-only response as success', async () => {
      const { service } = setupSync();
      service['resolveSyncSelection'] = jest.fn().mockReturnValue({
        syncIncludePublicInfo: false,
        syncIncludeInviteLinks: false,
        syncIncludeHistoricalPosts: false,
        syncIncludePostMetrics: false,
        syncIncludeOlderPosts: false,
        syncIncludeChannelStats: true,
        syncIncludeManagedPosts: false,
        syncIncludeAudienceSnapshot: false,
      });
      service['syncBroadcastStats'] = jest.fn().mockResolvedValue({
        success: false,
        sourceStatus: 'SKIPPED',
        normalizedStatus: 'flood_wait',
        snapshot: { normalizedStats: { status: 'available' } },
      });
      const result = await service.syncNow('user', 'channel');
      expect(result.status).toBe('partial');
      expect(result.steps).toContainEqual(
        expect.objectContaining({ step: 'broadcast_stats', status: 'skipped' }),
      );
    });

    it('continues optional failures in order and reports a partial sync', async () => {
      const { service, clearByPrefix } = setupSync();
      const calls: string[] = [];
      service['syncHistorical'] = jest
        .fn()
        .mockImplementation(
          (
            _user: string,
            _channel: string,
            dto: { telegramUserAccountId: string; syncInviteLinks?: boolean },
          ) => {
            calls.push(dto.telegramUserAccountId);
            return Promise.resolve({
              imported: 1,
              updated: 2,
              postsUpdated: 3,
              inviteLinksScope: dto.syncInviteLinks
                ? 'PARTIAL_ADMINS'
                : undefined,
            });
          },
        );
      service['syncBroadcastStats'] = jest
        .fn()
        .mockImplementation(
          (
            _user: string,
            _channel: string,
            dto: { telegramUserAccountId?: string },
          ) => {
            calls.push('stats');
            expect(dto.telegramUserAccountId).toBeUndefined();
            return Promise.reject(new Error('stats unavailable'));
          },
        );
      service['syncManagedPosts'] = jest.fn().mockImplementation(async () => {
        calls.push('managed');
        throw new Error('managed unavailable');
      });

      const result = await service.syncNow('user', 'channel');

      expect(calls).toEqual([
        TelegramChannelDataType.POSTS,
        TelegramChannelDataType.INVITE_LINKS,
        'stats',
        'managed',
      ]);
      expect(result.status).toBe('partial');
      expect(result.steps.map((step) => [step.step, step.status])).toEqual([
        ['historical_posts', 'success'],
        ['invite_links', 'partial'],
        ['broadcast_stats', 'failed'],
        ['managed_posts', 'skipped'],
        ['admission_analytics', 'skipped'],
      ]);
      expect(clearByPrefix).toHaveBeenCalled();
    });

    it('continues independent stages and invalidates reads after a history failure', async () => {
      const { service, clearByPrefix } = setupSync();
      const failure = new Error('history failed');
      service['syncHistorical'] = jest.fn().mockRejectedValue(failure);
      service['syncBroadcastStats'] = jest.fn();
      service['syncManagedPosts'] = jest.fn();

      expect(await service.syncNow('user', 'channel')).toMatchObject({ status: 'partial' });
      expect(service['syncBroadcastStats']).toHaveBeenCalled();
      expect(service['syncManagedPosts']).toHaveBeenCalled();
      expect(clearByPrefix).toHaveBeenCalled();
    });

    it('does not duplicate an audience snapshot created by post metrics', async () => {
      const { service } = setupSync();
      service['resolveSyncSelection'].mockReturnValue({
        syncIncludePublicInfo: false,
        syncIncludeInviteLinks: false,
        syncIncludeHistoricalPosts: false,
        syncIncludePostMetrics: true,
        syncIncludeOlderPosts: false,
        syncIncludeChannelStats: false,
        syncIncludeManagedPosts: false,
        syncIncludeAudienceSnapshot: true,
      });
      service['syncSelectionTotalSteps'].mockReturnValue(2);
      service['syncPostsMetrics'] = jest.fn().mockResolvedValue({
        syncedPosts: 1,
        audienceSnapshot: { id: 'snapshot-from-metrics' },
      });
      service['createAudienceSnapshotSafely'] = jest.fn();

      await service.syncNow('user', 'channel');

      expect(service['syncPostsMetrics']).toHaveBeenCalledTimes(1);
      expect(service['createAudienceSnapshotSafely']).not.toHaveBeenCalled();
    });

    it('runs the selected audience snapshot when post metrics are unchanged', async () => {
      const { service } = setupSync();
      service['resolveSyncSelection'].mockReturnValue({
        syncIncludePublicInfo: false,
        syncIncludeInviteLinks: false,
        syncIncludeHistoricalPosts: false,
        syncIncludePostMetrics: true,
        syncIncludeOlderPosts: false,
        syncIncludeChannelStats: false,
        syncIncludeManagedPosts: false,
        syncIncludeAudienceSnapshot: true,
      });
      service['syncSelectionTotalSteps'].mockReturnValue(2);
      service['syncPostsMetrics'] = jest
        .fn()
        .mockResolvedValue({ syncedPosts: 0, audienceSnapshot: null });
      service['createAudienceSnapshotSafely'] = jest
        .fn()
        .mockResolvedValue({ id: 'snapshot' });

      await service.syncNow('user', 'channel');

      expect(service['createAudienceSnapshotSafely']).toHaveBeenCalledTimes(1);
    });

    it('still runs the selected audience snapshot after post metrics fail', async () => {
      const { service } = setupSync();
      service['resolveSyncSelection'].mockReturnValue({
        syncIncludePublicInfo: false,
        syncIncludeInviteLinks: false,
        syncIncludeHistoricalPosts: false,
        syncIncludePostMetrics: true,
        syncIncludeOlderPosts: false,
        syncIncludeChannelStats: false,
        syncIncludeManagedPosts: false,
        syncIncludeAudienceSnapshot: true,
      });
      service['syncSelectionTotalSteps'].mockReturnValue(2);
      service['syncPostsMetrics'] = jest
        .fn()
        .mockRejectedValue(new Error('metrics unavailable'));
      service['createAudienceSnapshotSafely'] = jest
        .fn()
        .mockResolvedValue({ id: 'snapshot' });

      const result = await service.syncNow('user', 'channel');

      expect(service['createAudienceSnapshotSafely']).toHaveBeenCalledTimes(1);
      expect(result.status).not.toBe('success');
    });

    it('saves the selected post count with the per-channel sync scope', async () => {
      const { service, updateChannel } = setupSync();
      service['syncHistorical'] = jest.fn().mockResolvedValue({
        imported: 0,
        updated: 0,
        postsUpdated: 3,
      });
      service['syncBroadcastStats'] = jest.fn().mockResolvedValue({
        success: false,
      });
      service['syncManagedPosts'] = jest.fn().mockResolvedValue({
        status: 'skipped',
      });

      await service.syncNow('user', 'channel', {
        saveSelection: true,
        postLimit: 75,
      });

      expect(updateChannel).toHaveBeenCalledWith({
        where: { id: 'channel' },
        data: expect.objectContaining({ postSyncLimit: 75 }),
      });
      expect(service['syncHistorical']).toHaveBeenCalledWith(
        'user',
        'channel',
        expect.objectContaining({ postLimit: 75 }),
        undefined,
        expect.any(Object),
      );
    });
  });

  describe('managed publication failure semantics', () => {
    it('marks the local post failed when Telegram publishes but the DB commit fails', async () => {
      const post = {
        id: 'post',
        workspaceId: 'workspace',
        telegramChannelId: 'channel',
        title: 'Post',
        text: 'Publish me',
        imageUrls: [],
        buttonRows: [],
        status: TelegramManagedPostStatus.DRAFT,
        telegramMessageIds: [],
        telegramScheduledMessageIds: [],
        groupId: null,
      };
      const failureUpdate = jest
        .fn()
        .mockRejectedValueOnce(new Error('database commit failed'))
        .mockResolvedValueOnce({
          ...post,
          status: TelegramManagedPostStatus.FAILED,
        });
      const prisma = {
        telegramManagedPost: {
          findFirst: jest.fn().mockResolvedValue(post),
          update: failureUpdate,
          findUnique: jest.fn(),
        },
        telegramChannel: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'channel',
            workspaceId: 'workspace',
            isActive: true,
            username: 'example',
            telegramChatId: '-100123',
          }),
        },
        $transaction: jest
          .fn()
          .mockImplementation(async (callback) => callback(prisma)),
      };
      const publishPost = jest.fn().mockResolvedValue(['42']);
      const service = createTelegramChannelsTestHarness(
        prisma as never,
        {} as never,
        { clearByPrefix: jest.fn() } as never,
        {} as never,
        { publishPost } as never,
        {
          sourcesForChannel: jest.fn().mockResolvedValue([
            {
              sourceId: 'account',
              sourceType: TelegramSourceType.MTPROTO,
              permissions: { canPostMessages: true },
            },
          ]),
        } as never,
        {} as never,
      );
      service['workspace'] = jest.fn().mockResolvedValue('workspace');
      service['createManagedPostRevision'] = jest.fn();
      service['resolveInternalPostLinksForPublish'] = jest
        .fn()
        .mockResolvedValue('Publish me');
      service['renderManagedPostText'] = jest.fn().mockReturnValue({
        html: 'Publish me',
        richHtml: null,
        captionHtml: 'Publish me',
        followupHtmlParts: [],
        textHtmlParts: ['Publish me'],
        publishMode: 'TEXT_ONLY',
      });
      service['connectedAccount'] = jest.fn().mockResolvedValue({});
      service['accountCredentials'] = jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      });

      await expect(
        service.publishManagedPostNow('user', 'channel', 'post', {}),
      ).rejects.toEqual(new BadRequestException('database commit failed'));

      expect(publishPost).toHaveBeenCalledTimes(1);
      expect(failureUpdate).toHaveBeenLastCalledWith({
        where: { id: 'post', workspaceId: 'workspace', telegramChannelId: 'channel' },
        data: expect.objectContaining({
          status: TelegramManagedPostStatus.FAILED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.UNKNOWN,
          lastError: 'database commit failed',
        }),
      });
    });
  });

  it('keeps a channel update inside the workspace-scoped transaction', async () => {
    const transactionEvents: string[] = [];
    const prisma = {
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'channel',
          workspaceId: 'workspace',
          assignedMemberId: 'member',
        }),
        update: jest.fn().mockImplementation(async ({ where }) => {
          transactionEvents.push(`channel:${where.id}`);
          return { id: 'channel' };
        }),
      },
      $transaction: jest.fn().mockImplementation(async (callback) => {
        transactionEvents.push('begin');
        const result = await callback(prisma);
        transactionEvents.push('commit');
        return result;
      }),
    };
    const service = makeService(prisma);
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['findOne'] = jest.fn().mockResolvedValue({
      id: 'channel',
      workspaceId: 'workspace',
      assignedMemberId: 'member',
    });
    service['ensureTelegramChannelImportPolicyColumnsAvailable'] = jest.fn();

    await service.update('user', 'channel', { title: 'Updated' });

    expect(service['findOne']).toHaveBeenCalledWith('user', 'channel');
    expect(transactionEvents).toEqual(['begin', 'channel:channel', 'commit']);
  });

  it('treats missing revision storage as a supported no-op', async () => {
    const create = jest.fn();
    const store = new TelegramManagedPostRevisionStore({
      $queryRaw: jest.fn().mockResolvedValue([{ exists: null }]),
      telegramManagedPostRevision: { create },
    } as never);

    await expect(
      store.createManagedPostRevision(
        { $queryRaw: jest.fn().mockResolvedValue([{ exists: null }]) } as never,
        {} as never,
        'before_edit',
      ),
    ).resolves.toBeUndefined();

    expect(create).not.toHaveBeenCalled();
  });

  it('reattributes only workspace invite links and commits the mapped creator changes together', async () => {
    const update = jest.fn().mockResolvedValue({});
    const transaction = jest.fn().mockResolvedValue([]);
    const service = makeService({
      workspaceMember: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'member', telegramUsername: '@owner' }]),
      },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramInviteLink: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'link',
            creatorTelegramUserId: null,
            creatorUsername: 'owner',
            creatorFirstName: null,
            creatorLastName: null,
            creatorPhotoUrl: null,
          },
        ]),
        update,
      },
      $transaction: transaction,
    });

    await service.reattributeWorkspaceInviteLinks('workspace');

    expect(service['prisma'].telegramInviteLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'workspace' } }),
    );
    expect(update).toHaveBeenCalledWith({
      where: { id: 'link' },
      data: {
        creatorMemberId: 'member',
        creatorMatchSource:
          TelegramInviteLinkCreatorMatchSource.MEMBER_USERNAME,
        creatorUsername: 'owner',
      },
    });
    expect(transaction).toHaveBeenCalledWith([expect.any(Promise)]);
  });

  it('creates and attaches a post group within one workspace-scoped transaction', async () => {
    const events: string[] = [];
    const tx = {
      icon: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async () => {
          events.push('create-icon');
          return { id: 'heart-icon' };
        }),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockImplementation(async () => {
          events.push('load-posts');
          return [{ id: 'post', groupId: 'old-group' }];
        }),
        update: jest.fn().mockImplementation(async () => {
          events.push('attach-post');
          return {};
        }),
      },
      postGroup: {
        create: jest.fn().mockImplementation(async () => {
          events.push('create-group');
          return { id: 'new-group' };
        }),
      },
    };
    const prisma = {
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ id: 'channel' }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'author-member' }),
      },
      $transaction: jest.fn().mockImplementation(async (callback) => {
        events.push('begin');
        const result = await callback(tx);
        events.push('commit');
        return result;
      }),
    };
    const service = createTelegramChannelsTestHarness(
      prisma as never,
      {
        resolveWorkspaceMembershipForUser: jest
          .fn()
          .mockResolvedValue({ id: 'member', workspaceId: 'workspace' }),
      } as never,
      { clearByPrefix: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    service['ensurePostGroupSystemColumnsAvailable'] = jest.fn();
    service['normalizePostGroupNumbering'] = jest
      .fn()
      .mockImplementation(async (_tx, groupId) =>
        events.push(`normalize:${groupId}`),
      );
    service['postGroupForWorkspace'] = jest
      .fn()
      .mockResolvedValue({ id: 'new-group' });

    await service.createPostGroup('user', {
      telegramChannelId: 'channel',
      title: 'Group',
      icon: '❤️',
      createdByMemberId: 'author-member',
      postIds: ['post'],
    });

    expect(prisma.workspaceMember.findFirst).toHaveBeenCalledWith({
      where: { id: 'author-member', workspaceId: 'workspace' },
      select: { id: true },
    });
    expect(tx.postGroup.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        createdByMemberId: 'author-member',
        icon: 'heart-icon',
      }),
    });
    expect(tx.icon.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: 'workspace',
        type: 'emoji',
        emoji: '❤️',
      }),
      select: { id: true },
    });

    expect(events).toEqual([
      'begin',
      'create-icon',
      'load-posts',
      'create-group',
      'attach-post',
      'normalize:old-group',
      'normalize:new-group',
      'commit',
    ]);
  });

  it('rolls back posts already moved when a later group move fails', async () => {
    const service = makeService({
      postGroup: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'group',
          telegramChannelId: 'source',
          posts: [{ id: 'first' }, { id: 'second' }],
        }),
      },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ id: 'target' }),
      },
    });
    service['workspace'] = jest.fn().mockResolvedValue('workspace');
    service['moveManagedPostInternal'] = jest
      .fn()
      .mockResolvedValueOnce({
        result: {
          postId: 'first',
          title: 'First',
          previousStatus: TelegramManagedPostStatus.DRAFT,
          newStatus: TelegramManagedPostStatus.DRAFT,
          success: true,
        },
      })
      .mockResolvedValueOnce({
        result: {
          postId: 'second',
          title: 'Second',
          previousStatus: TelegramManagedPostStatus.DRAFT,
          newStatus: TelegramManagedPostStatus.FAILED,
          success: false,
          error: 'move failed',
        },
      })
      .mockResolvedValueOnce({
        result: {
          postId: 'first',
          title: 'First',
          previousStatus: TelegramManagedPostStatus.DRAFT,
          newStatus: TelegramManagedPostStatus.DRAFT,
          success: true,
        },
      });

    await expect(
      service.movePostGroup('user', 'group', {
        targetTelegramChannelId: 'target',
      }),
    ).rejects.toEqual(
      new BadRequestException(
        'Could not move group. move failed. The group was left in the original channel.',
      ),
    );
    expect(service['moveManagedPostInternal'].mock.calls).toEqual([
      ['workspace', 'first', 'target', true, 'user'],
      ['workspace', 'second', 'target', true, 'user'],
      ['workspace', 'first', 'source', true, 'user'],
    ]);
  });
});
