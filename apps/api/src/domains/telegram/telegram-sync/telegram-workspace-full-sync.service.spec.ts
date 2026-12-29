/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest mocks intentionally use partial canonical sync results. */
import { Logger } from '@nestjs/common';
jest.mock('../../growth/ad-campaigns/ad-campaign-invite-window-sync', () => ({
  loadDueCampaignInviteWindows: jest.fn().mockResolvedValue(new Map()),
}));

jest.mock('../telegram-channels/telegram-invite-tracked-promotions', () => ({
  loadTrackedPromotionLinks: jest.fn().mockResolvedValue(new Map()),
}));
import { loadTrackedPromotionLinks } from '../telegram-channels/telegram-invite-tracked-promotions';
import { loadDueCampaignInviteWindows } from '../../growth/ad-campaigns/ad-campaign-invite-window-sync';
import { AdCampaignInviteWindowsService } from '../../growth/ad-campaigns/ad-campaign-invite-windows.service';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramChannelRoleRecovery } from './telegram-channel-role-recovery';
import { InviteLinkDiscoveryBudget } from './invite-link-discovery-budget';
import { TelegramWorkspaceFullSyncService } from './telegram-workspace-full-sync.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';

function channel(
  id: string,
  title: string,
  enabled = true,
  autoSyncEnabled = true,
) {
  return {
    id,
    title,
    autoSyncEnabled,
    syncIncludePublicInfo: enabled,
    syncIncludeInviteLinks: false,
    syncIncludeHistoricalPosts: false,
    syncIncludePostMetrics: false,
    syncIncludeOlderPosts: false,
    syncIncludeChannelStats: false,
    syncIncludeManagedPosts: false,
    syncIncludeAudienceSnapshot: false,
    adminLinks: [{ telegramUserAccountIntegrationId: `account-${id}` }],
  };
}

describe('TelegramWorkspaceFullSyncService', () => {
  it('continues to the next channel after a media read times out', async () => {
    jest.useFakeTimers();
    try {
      const mtproto = new TelegramMtprotoClient();
      jest.spyOn(mtproto as never, 'createClient').mockResolvedValue({
        getEntity: jest.fn().mockResolvedValue({}),
        getMessages: jest.fn(() => new Promise(() => {})),
      } as never);
      jest
        .spyOn(mtproto as never, 'closeClient')
        .mockResolvedValue(undefined as never);
      const syncNow = jest.fn(async (_user: string, id: string) => {
        if (id === 'first')
          await mtproto.downloadChannelMessagesMedia({
            apiId: '1',
            apiHash: 'hash',
            session: 'workspace-timeout',
            channelRef: '@example',
            messageIds: ['1'],
            allowPartial: true,
          });
        return { status: 'success' };
      });
      const service = new TelegramWorkspaceFullSyncService(
        {
          workspace: {
            findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Test' }),
          },
          workspaceMember: {
            findFirst: jest.fn().mockResolvedValue({ userId: 'user' }),
          },
          telegramChannel: {
            findMany: jest
              .fn()
              .mockResolvedValue([
                channel('first', 'First'),
                channel('second', 'Second'),
              ]),
          },
        } as never,
        {
          registerRequestByContextId: jest.fn(),
          resolve: jest.fn().mockResolvedValue({ syncNow }),
        } as never,
        {} as never,
      );
      const result = service.syncWorkspace({
        workspaceId: 'ws',
        actor: { type: 'MANUAL', userId: 'user' },
      });
      await jest.advanceTimersByTimeAsync(180_000);
      expect((await result).successful).toBe(2);
      expect(syncNow.mock.calls.map((call) => call[1])).toEqual([
        'first',
        'second',
      ]);
    } finally {
      jest.useRealTimers();
    }
  });
  it('reuses canonical channel sync and isolates channel failures', async () => {
    const canonicalSync = jest
      .fn()
      .mockResolvedValueOnce({ status: 'success' })
      .mockRejectedValueOnce(
        new Error('token=private-value provider request failed'),
      );
    const prisma = {
      telegramInviteLink: { count: async () => 0 },
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Business' }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'actor-1' }),
      },
      telegramChannel: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            channel('channel-1', 'One'),
            channel('channel-2', 'Two'),
            channel('channel-3', 'Three', false),
          ]),
      },
    };
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn().mockResolvedValue({ syncNow: canonicalSync }),
    };
    const service = new TelegramWorkspaceFullSyncService(
      prisma as never,
      moduleRef as never,
      { recover: jest.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await service.syncWorkspace({
      workspaceId: 'workspace-1',
      actor: { type: 'SCHEDULED_TASK', nightly: true },
    });

    expect(canonicalSync).toHaveBeenNthCalledWith(1, 'actor-1', 'channel-1', {
      saveSelection: false,
    });
    expect(canonicalSync).toHaveBeenNthCalledWith(2, 'actor-1', 'channel-2', {
      saveSelection: false,
    });
    expect(result).toMatchObject({
      total: 3,
      successful: 1,
      failed: 1,
      skipped: 1,
    });
    expect(result.failures[0].reason).not.toContain('private-value');
  });

  it('refreshes all due tracked campaign links even if normal invite sync is off and another section is partial', async () => {
    const canonicalSync = jest
      .fn()
      .mockResolvedValue({ status: 'partial', steps: [] });
    const prisma = {
      telegramInviteLink: { count: async () => 0 },
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Business' }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'actor' }),
      },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...channel('destination', 'Destination', false),
            inviteLinks: [{ id: 'tracking-link' }],
          },
        ]),
      },
    };
    jest.mocked(loadDueCampaignInviteWindows).mockResolvedValueOnce(
      new Map([
        [
          'destination',
          [
            { campaignId: 'campaign', inviteLinkId: 'tracking-link' },
            { campaignId: 'campaign', inviteLinkId: 'second-link' },
          ],
        ],
      ]),
    );
    const refresh = jest.fn().mockResolvedValue([]);
    const service = new TelegramWorkspaceFullSyncService(
      prisma as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: jest.fn((type: unknown) =>
          Promise.resolve(
            type === AdCampaignInviteWindowsService
              ? { refresh }
              : { syncNow: canonicalSync },
          ),
        ),
      } as never,
      { recover: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await service.syncWorkspace({
      workspaceId: 'workspace',
      actor: { type: 'SCHEDULED_TASK', nightly: true },
    });
    expect(refresh).toHaveBeenCalledWith('actor', 'campaign', [
      'tracking-link',
      'second-link',
    ]);
    expect(loadDueCampaignInviteWindows).toHaveBeenCalledWith(
      prisma,
      'workspace',
      ['destination'],
      expect.any(Date),
    );
    expect(canonicalSync).toHaveBeenCalledWith('actor', 'destination', {
      saveSelection: false,
      syncIncludeInviteLinks: true,
    });
  });

  it('enables invite reconciliation for a channel targeted by a completed VP', async () => {
    jest
      .mocked(loadTrackedPromotionLinks)
      .mockResolvedValueOnce(new Map([['destination', new Set(['vp-link'])]]));
    const syncNow = jest.fn().mockResolvedValue({ status: 'success' });
    const service = new TelegramWorkspaceFullSyncService(
      {
        workspace: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Business' }),
        },
        workspaceMember: {
          findFirst: jest.fn().mockResolvedValue({ userId: 'actor' }),
        },
        telegramChannel: {
          findMany: jest
            .fn()
            .mockResolvedValue([channel('destination', 'Destination', false)]),
        },
      } as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: jest.fn().mockResolvedValue({ syncNow }),
      } as never,
      { recover: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await service.syncWorkspace({
      workspaceId: 'workspace',
      actor: { type: 'SCHEDULED_TASK', nightly: true },
    });
    expect(syncNow).toHaveBeenCalledWith('actor', 'destination', {
      saveSelection: false,
      syncIncludeInviteLinks: true,
    });
  });

  it('filters disabled automatic sync channels before canonical sync is invoked', async () => {
    const prisma = {
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Business' }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'actor-1' }),
      },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn(),
    };
    const service = new TelegramWorkspaceFullSyncService(
      prisma as never,
      moduleRef as never,
      { recover: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await service.syncWorkspace({
      workspaceId: 'workspace-1',
      actor: { type: 'SCHEDULED_TASK', nightly: true },
    });

    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          autoSyncEnabled: true,
          isActive: true,
          adminLinks: {
            some: {
              telegramUserAccountIntegration: {
                isActive: true,
                status: 'connected',
              },
            },
          },
        }),
      }),
    );
  });

  it('manually syncs active auto-disabled channels with an unsaved override', async () => {
    const syncNow = jest.fn().mockResolvedValue({ status: 'success' });
    const prisma = {
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Business' }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'user-1' }),
      },
      telegramChannel: {
        findMany: jest
          .fn()
          .mockResolvedValue([channel('channel-1', 'One', false, false)]),
      },
    };
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn().mockResolvedValue({ syncNow }),
    };
    const service = new TelegramWorkspaceFullSyncService(
      prisma as never,
      moduleRef as never,
      { recover: jest.fn().mockResolvedValue(undefined) } as never,
    );
    const selection = {
      syncIncludePublicInfo: false,
      syncIncludeInviteLinks: false,
      syncIncludeHistoricalPosts: false,
      syncIncludePostMetrics: true,
      syncIncludeOlderPosts: false,
      syncIncludeChannelStats: false,
      syncIncludeManagedPosts: false,
      syncIncludeAudienceSnapshot: true,
    };
    await service.syncWorkspace({
      workspaceId: 'workspace-1',
      actor: { type: 'MANUAL', userId: 'user-1' },
      selection,
    });
    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace-1',
          isActive: true,
          archivedAt: null,
          adminLinks: { some: {} },
        },
      }),
    );
    expect(syncNow).toHaveBeenCalledWith('user-1', 'channel-1', {
      ...selection,
      saveSelection: false,
    });

    // One channel of a job stays inside what a person may synchronize.
    prisma.telegramChannel.findMany.mockClear();
    await service.syncWorkspace({
      workspaceId: 'workspace-1',
      actor: { type: 'MANUAL', userId: 'user-1' },
      selection,
      channelIds: ['channel-1'],
    });
    await service.manualSyncChannels('workspace-1');
    const manual = {
      workspaceId: 'workspace-1',
      isActive: true,
      archivedAt: null,
      adminLinks: { some: {} },
    };
    expect(
      prisma.telegramChannel.findMany.mock.calls.map(([{ where }]) => where),
    ).toEqual([{ ...manual, id: { in: ['channel-1'] } }, manual]);
  });

  it('rejects a manual sync with an empty selection', async () => {
    const service = new TelegramWorkspaceFullSyncService(
      {} as never,
      {} as never,
      { recover: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await expect(
      service.syncWorkspace({
        workspaceId: 'workspace-1',
        actor: { type: 'MANUAL', userId: 'user-1' },
        selection: {
          syncIncludePublicInfo: false,
          syncIncludeInviteLinks: false,
          syncIncludeHistoricalPosts: false,
          syncIncludePostMetrics: false,
          syncIncludeOlderPosts: false,
          syncIncludeChannelStats: false,
          syncIncludeManagedPosts: false,
          syncIncludeAudienceSnapshot: false,
        },
      }),
    ).rejects.toThrow('Select at least one sync section');
  });

  it('revalidates a System Bot actor against the requested workspace', async () => {
    const prisma = {
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Business' }),
      },
      workspaceMember: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new TelegramWorkspaceFullSyncService(
      prisma as never,
      {} as never,
      { recover: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(
      service.syncWorkspace({
        workspaceId: 'workspace-1',
        actor: { type: 'SYSTEM_BOT', userId: 'user-1' },
      }),
    ).rejects.toThrow('No authorized workspace actor');
    expect(prisma.workspaceMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace-1', userId: 'user-1' },
      }),
    );
  });

  it('counts a partial canonical result as failed with sanitized step context', async () => {
    const canonicalSync = jest.fn().mockResolvedValue({
      status: 'partial',
      steps: [
        { step: 'channel_info', status: 'success', message: 'Done' },
        {
          step: 'post_metrics',
          status: 'partial',
          message: 'token=private-value provider returned partial data',
        },
      ],
    });
    const prisma = {
      telegramInviteLink: { count: async () => 0 },
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Business' }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'actor-1' }),
      },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([channel('channel-1', 'One')]),
      },
    };
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn().mockResolvedValue({ syncNow: canonicalSync }),
    };
    const service = new TelegramWorkspaceFullSyncService(
      prisma as never,
      moduleRef as never,
      { recover: jest.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await service.syncWorkspace({
      workspaceId: 'workspace-1',
      actor: { type: 'SCHEDULED_TASK', nightly: true },
    });

    expect(result).toMatchObject({ successful: 0, failed: 1, skipped: 0 });
    expect(result.failures[0]?.reason).toContain('post_metrics');
    expect(result.failures[0]?.reason).not.toContain('private-value');
  });

  it('streams the current channel, nested sync step, and completed channel count', async () => {
    const syncNow = jest
      .fn()
      .mockImplementation(
        async (
          _userId: string,
          _channelId: string,
          _selection: unknown,
          onProgress: (item: unknown, current: number, total: number) => void,
        ) => {
          onProgress(
            {
              phase: 'saving_invite_links',
              message: 'Saving invite links…',
              stageCurrent: 3,
              stageTotal: 8,
            },
            3,
            8,
          );
          return { status: 'success' };
        },
      );
    const prisma = {
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Business' }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'actor-1' }),
      },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([channel('channel-1', 'One')]),
      },
    };
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn().mockResolvedValue({ syncNow }),
    };
    const service = new TelegramWorkspaceFullSyncService(
      prisma as never,
      moduleRef as never,
      { recover: jest.fn().mockResolvedValue(undefined) } as never,
    );
    const onProgress = jest.fn();

    await service.syncWorkspace({
      workspaceId: 'workspace-1',
      actor: { type: 'MANUAL', userId: 'actor-1' },
      selection: {
        syncIncludePublicInfo: false,
        syncIncludeInviteLinks: true,
        syncIncludeHistoricalPosts: false,
        syncIncludePostMetrics: false,
        syncIncludeOlderPosts: false,
        syncIncludeChannelStats: false,
        syncIncludeManagedPosts: false,
        syncIncludeAudienceSnapshot: false,
      },
      onProgress,
    });

    expect(onProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        phase: 'channel_started',
        channelTitle: 'One',
      }),
      1,
      1,
    );
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: 'channel_progress',
        message: 'Saving invite links…',
        stageCurrent: 3,
        stageTotal: 8,
      }),
      1,
      1,
    );
    expect(onProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: 'channel_completed',
        successful: 1,
      }),
      1,
      1,
    );
  });
});

it('recovers a channel without any source before scheduled selection, without opening the account UI', async () => {
  let linked = false;
  const syncNow = jest.fn().mockResolvedValue({ status: 'success' });
  const account = {
    id: 'owner',
    sessionEncrypted: 'x',
    sessionIv: 'x',
    sessionAuthTag: 'x',
  };
  const prisma = {
    workspace: { findUniqueOrThrow: async () => ({ name: 'Test' }) },
    workspaceMember: { findFirst: async () => ({ userId: 'actor' }) },
    telegramUserAccountIntegration: {
      count: async () => 2,
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'deferred' }, { id: 'owner' }]),
      findFirst: jest.fn().mockResolvedValue(account),
    },
    telegramChannel: {
      count: async () => 1,
      findMany: jest.fn(async ({ where }) => {
        if (where.adminLinks?.some)
          return linked ? [channel('lost', 'Lost')] : [];
        return [{ id: 'lost', telegramChatId: '524' }];
      }),
    },
    telegramChannelAdminLink: {
      createMany: jest.fn(() => {
        linked = true;
      }),
    },
    telegramChannelSourceAccess: { updateMany: jest.fn() },
    $transaction: jest.fn(async (run) => run(prisma)),
  };
  const catalog = new TelegramSourceAccessService(prisma as never);
  const write = jest
    .spyOn(catalog, 'upsertAccess')
    .mockResolvedValue({} as never);
  const scan = jest
    .fn()
    .mockResolvedValue({
      complete: true,
      channels: [{ id: '-100524', isCreator: true }],
    });
  const budget = new InviteLinkDiscoveryBudget();
  budget.recordFloodWait('deferred', new Error('FLOOD_WAIT_60'));
  const recovery = new TelegramChannelRoleRecovery(
    prisma as never,
    { decrypt: () => 'fixture' } as never,
    { getAdminChannelsWithProfile: scan } as never,
    catalog,
    budget,
  );
  const service = new TelegramWorkspaceFullSyncService(
    prisma as never,
    {
      registerRequestByContextId: jest.fn(),
      resolve: async () => ({ syncNow }),
    } as never,
    recovery,
  );
  await service.syncWorkspace({
    workspaceId: 'w',
    actor: { type: 'SCHEDULED_TASK', nightly: true },
  });
  await recovery.recover('w');
  expect(scan).toHaveBeenCalledTimes(1);
  expect(prisma.telegramUserAccountIntegration.findFirst).toHaveBeenCalledWith({
    where: expect.objectContaining({
      workspaceId: 'w',
      id: 'owner',
      mtprotoPublishingEnabled: false,
    }),
  });
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining({
      workspaceId: 'w',
      channelId: 'lost',
      sourceId: 'owner',
      role: 'OWNER',
    }),
    prisma,
    expect.any(Date),
  );
  expect(syncNow).toHaveBeenCalledWith('actor', 'lost', {
    saveSelection: false,
  });
});

it('counts channels with a failed section and warns about each without its links', async () => {
  const warn = jest
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);
  const failedStep = {
    step: 'invite_links',
    status: 'failed',
    message:
      'No reader for https://t.me/+secret and t.me/joinchat/x session=private-value password="two private words" {"session":"a\\"b private"}',
  };
  const partialStep = {
    step: 'invite_links',
    status: 'partial',
    message: 'Invite-link visibility is partial',
  };
  const syncNow = jest
    .fn()
    .mockResolvedValueOnce({
      status: 'partial',
      steps: [{ step: 'posts', status: 'success' }, failedStep],
    })
    .mockResolvedValueOnce({ status: 'partial', steps: [partialStep] });
  const count = jest
    .fn()
    .mockResolvedValueOnce(7)
    .mockRejectedValueOnce(new Error('db'));
  const service = new TelegramWorkspaceFullSyncService(
    {
      workspace: { findUniqueOrThrow: async () => ({ name: 'W' }) },
      workspaceMember: { findFirst: async () => ({ userId: 'actor' }) },
      telegramInviteLink: { count },
      telegramChannel: {
        findMany: async () => [channel('c1', 'One'), channel('c2', 'Two')],
      },
    } as never,
    {
      registerRequestByContextId: jest.fn(),
      resolve: async () => ({ syncNow }),
    } as never,
    { recover: async () => undefined } as never,
  );
  const result = await service.syncWorkspace({
    workspaceId: 'w',
    actor: { type: 'SCHEDULED_TASK', nightly: true },
  });
  expect(result).toMatchObject({
    successful: 0,
    failed: 2,
    channelsWithErrors: 1,
  });
  const lines = warn.mock.calls.map(([line]) => String(line));
  expect(lines).toEqual([
    'Channel sync incomplete for channel=c1, links not read=7: invite_links: No reader for [link] and [link] session=[REDACTED] password=[REDACTED] {"session":"[REDACTED]"}',
    'Channel sync incomplete for channel=c2, links not read=unknown: invite_links: Invite-link visibility is partial',
  ]);
  expect(count).toHaveBeenCalledWith({
    where: {
      workspaceId: 'w',
      telegramChannelId: 'c1',
      isRevoked: false,
      OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: expect.any(Date) } }],
    },
  });
  warn.mockRestore();
});
