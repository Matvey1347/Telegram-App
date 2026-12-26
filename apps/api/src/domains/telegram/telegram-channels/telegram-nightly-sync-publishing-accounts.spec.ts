import { TelegramSourceAccessService } from '../../../telegram/shared/imports/telegram-source-access.service';
import { TelegramWorkspaceFullSyncService } from '../telegram-sync/telegram-workspace-full-sync.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelSyncOrchestrator } from './telegram-channel-sync.orchestrator';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';

jest.mock(
  '../../growth/ad-campaigns/ad-campaign-invite-window-sync',
  () => ({ loadDueCampaignInviteWindows: async () => new Map() }),
);
jest.mock('./telegram-invite-tracked-promotions', () => ({
  loadTrackedPromotionLinks: async () => new Set(),
}));

/** A service whose every method answers nothing. */
const silent = () =>
  new Proxy(
    {},
    { get: (_t, name) => (name === 'then' ? undefined : async () => undefined) },
  );

/** The nightly sync of one channel with only the invite-links section on. */
async function night(accounts: { id: string; publishing: boolean }[]) {
  const channel = {
    id: 'c',
    title: 'Channel',
    username: null,
    telegramChatId: '423',
    isActive: true,
    automaticSyncEnabled: true,
    syncIncludeInviteLinks: true,
  };
  const prisma = {
    workspace: { findUniqueOrThrow: async () => ({ name: 'W' }) },
    workspaceMember: { findFirst: async () => ({ userId: 'actor' }) },
    telegramInviteLink: { count: async () => 3 },
    telegramChannel: {
      findMany: async () => [channel],
      findFirst: async () => ({ inviteOwnerProbeAfterId: null }),
      updateMany: async () => ({ count: 1 }),
    },
    telegramUserAccountIntegration: { findMany: async () => [] },
  };
  const rights = {
    isCreator: true,
    adminRights: { inviteUsers: true },
    canViewStats: false,
  };
  const catalog = new TelegramSourceAccessService(prisma as never);
  jest.spyOn(catalog, 'sourcesForChannel').mockResolvedValue(
    accounts.map(({ id, publishing }) => ({
      sourceId: id,
      sourceType: 'MTPROTO',
      mtprotoPublishingEnabled: publishing,
      ...catalog.normalizeMtprotoPermissions(rights),
    })) as never,
  );
  const support = new TelegramChannelsSupportService(
    ...([] as unknown as ConstructorParameters<
      typeof TelegramChannelsSupportService
    >),
  );
  jest.spyOn(support, 'workspace').mockResolvedValue('w');
  jest.spyOn(support, 'resolveSyncSelection').mockReturnValue({
    syncIncludeInviteLinks: true,
  } as never);
  const telegram = jest.fn(async () => ({
    kind: 'channel',
    telegramChatId: '423',
    ...rights,
  }));
  const access = new TelegramChannelAccessService(
    prisma as never,
    {} as never,
    { getPublicChannelInfo: telegram } as never,
    catalog,
    {} as never,
    {} as never,
    {} as never,
    support,
  );
  const connected = jest
    .spyOn(access, 'connectedAccount')
    .mockImplementation(
      async (_w, _c, id) =>
        ({
          id,
          mtprotoPublishingEnabled: accounts.find((a) => a.id === id)!
            .publishing,
        }) as never,
    );
  jest.spyOn(access, 'accountCredentials').mockReturnValue({} as never);
  const read = jest.fn(async () => ({ inviteLinksScope: 'ALL_ADMINS' }));
  const orchestrator = new TelegramChannelSyncOrchestrator(
    { info: () => undefined } as never,
    support,
    access,
    { findOne: async () => channel, postSyncLimitForChannel: async () => 50 } as never,
    silent() as never,
    { syncHistorical: read } as never,
    silent() as never,
    silent() as never,
    {
      finalize: async ({ steps }: { steps: { status: string }[] }) => ({
        status: steps.some(({ status }) => status === 'failed')
          ? 'failed'
          : 'success',
        steps,
      }),
    } as never,
    silent() as never,
    prisma as never,
  );
  const service = new TelegramWorkspaceFullSyncService(
    prisma as never,
    {
      registerRequestByContextId: jest.fn(),
      resolve: async () => orchestrator,
    } as never,
    { recover: async () => undefined } as never,
  );
  const result = await service.syncWorkspace({
    workspaceId: 'w',
    actor: { type: 'SCHEDULED_TASK', nightly: true },
  });
  return { result, telegram, connected, read };
}

describe('invite links in the nightly sync', () => {
  it('never calls an account that publishes, even when there is no other', async () => {
    const { result, telegram, connected, read } = await night([
      { id: 'owner', publishing: true },
      { id: 'admin', publishing: true },
    ]);
    expect(connected).not.toHaveBeenCalled();
    expect(telegram).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(result).toMatchObject({ successful: 0, channelsWithErrors: 1 });
    expect(result.failures[0].reason).toContain(
      'No connected Telegram account verified for INVITE_LINKS',
    );
  });

  it('reads through the account that does not publish', async () => {
    const { result, connected, read } = await night([
      { id: 'owner', publishing: true },
      { id: 'reader', publishing: false },
    ]);
    expect(connected.mock.calls.map(([, , id]) => id)).toEqual(['reader']);
    expect(read).toHaveBeenCalledWith(
      'actor',
      'c',
      expect.objectContaining({ telegramUserAccountId: 'reader' }),
      undefined,
      expect.any(Object),
    );
    expect(result).toMatchObject({ successful: 1, failed: 0 });
  });
});
