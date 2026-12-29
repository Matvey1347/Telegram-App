import {
  TelegramChannelDataType,
  TelegramInviteLinkCreatorMatchSource,
} from '@prisma/client';
import {
  inviteLinkAutoSyncChannelWhere,
  inviteLinkDiscoveryEnabled,
  TelegramInviteLinksAutoSyncService,
} from './telegram-invite-links-auto-sync.service';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import {
  INVITE_DISCOVERY_LIMITS,
  InviteLinkDiscoveryBudget,
} from './invite-link-discovery-budget';

type CatalogRow = {
  url: string;
  telegramChannelId: string;
  joinedCount?: number;
  requestedCount?: number;
  adCampaignId?: string | null;
  [field: string]: unknown;
};

describe('TelegramInviteLinksAutoSyncService', () => {
  const flag = process.env.INVITE_LINKS_DISCOVERY_ENABLED;
  beforeEach(() => {
    process.env.INVITE_LINKS_DISCOVERY_ENABLED = 'true';
  });
  afterEach(() => {
    process.env.INVITE_LINKS_DISCOVERY_ENABLED = flag;
    if (flag === undefined) delete process.env.INVITE_LINKS_DISCOVERY_ENABLED;
  });
  it('enables discovery by default', () => {
    delete process.env.INVITE_LINKS_DISCOVERY_ENABLED;
    expect(inviteLinkDiscoveryEnabled()).toBe(true);
  });
  const cutoff = new Date('2026-11-01T00:00:00.000Z');
  const channel = (id: string, inviteLinksSyncFrom: Date | null = null) => ({
    id,
    username: null as string | null,
    telegramChatId: `-100${id.length}`,
    inviteLink: null,
    telegramAccessHash: 'hash',
    inviteLinksSyncFrom,
    inviteMembershipLastEventId: null as bigint | null,
    inviteDiscoveryCheckedAt: null as Date | null,
  });
  const remoteLink = (code: string, requestNeeded = false) => ({
    url: `https://t.me/+${code}`,
    title: `External ${code}`,
    telegramCreatorUserId: '501',
    creatorUsername: null,
    creatorFirstName: 'Admin',
    creatorLastName: null,
    creatorPhotoUrl: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    startDate: null,
    expireDate: null,
    usageLimit: null,
    usage: 3,
    requested: requestNeeded ? 2 : 0,
    requestNeeded,
    permanent: false,
    revoked: false,
  });
  const remote = (codes: Array<[string, boolean?]>, scope = 'ALL_ADMINS') => ({
    scope,
    links: codes.map(([code, request]) => remoteLink(code, request)),
    warnings: scope === 'ALL_ADMINS' ? [] : ['some links unavailable'],
  });
  const emptyMaps = {
    memberByTelegramUserId: new Map(),
    memberByMtprotoUsername: new Map(),
    memberByUsername: new Map(),
  };

  /** In-memory catalog that behaves like the unique key and `url IN`. */
  function setup(
    channels: ReturnType<typeof channel>[],
    catalog: CatalogRow[],
    budget = new InviteLinkDiscoveryBudget(
      { ...INVITE_DISCOVERY_LIMITS, minCallGapMs: 0 },
      Date.now,
      () => Promise.resolve(),
    ),
  ) {
    const prisma = {
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([{ id: 'account-1' }]),
      },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue(channels),
        updateMany: jest.fn(
          ({
            where,
            data,
          }: {
            where: { id: string };
            data: { inviteDiscoveryCheckedAt?: Date };
          }) => {
            // Durable cursor: later runs of the same fixture see the update.
            const stored = channels.find(({ id }) => id === where.id);
            if (stored && data.inviteDiscoveryCheckedAt) {
              stored.inviteDiscoveryCheckedAt = data.inviteDiscoveryCheckedAt;
            }
            return Promise.resolve({ count: 1 });
          },
        ),
      },
      telegramInviteLink: {
        findMany: jest.fn(
          ({
            where,
          }: {
            where: { telegramChannelId: string; url: { in: string[] } };
          }) =>
            Promise.resolve(
              catalog
                .filter(
                  (row) =>
                    row.telegramChannelId === where.telegramChannelId &&
                    where.url.in.includes(row.url),
                )
                .map(({ url }) => ({ url })),
            ),
        ),
        createMany: jest.fn(
          ({
            data,
            skipDuplicates,
          }: {
            data: CatalogRow[];
            skipDuplicates: boolean;
          }) => {
            let count = 0;
            for (const row of data) {
              const conflict = catalog.some(
                (existing) =>
                  existing.telegramChannelId === row.telegramChannelId &&
                  existing.url === row.url,
              );
              if (conflict && skipDuplicates) continue;
              if (conflict) {
                return Promise.reject(new Error('Unique constraint failed'));
              }
              catalog.push(row);
              count += 1;
            }
            return Promise.resolve({ count });
          },
        ),
      },
    };
    const access = {
      bestMtprotoAccountId: jest.fn().mockResolvedValue('account-1'),
      connectedAccount: jest
        .fn()
        .mockResolvedValue({
          id: 'account-1',
          mtprotoPublishingEnabled: false,
        }),
      accountCredentials: jest.fn().mockReturnValue({ session: 's' }),
      mtprotoChannelReference: jest.fn<
        unknown,
        [{ telegramChatId: string | null }]
      >((value) => ({ telegramChatId: value.telegramChatId })),
      verifiedSyncAccount: jest.fn(),
      sourcesForChannel: jest.fn().mockResolvedValue([]),
    };
    const mtproto = {
      getAllChannelInviteLinks: jest
        .fn()
        .mockResolvedValue(remote([['known'], ['legacy'], ['fresh', true]])),
      getPublicChannelInfo: jest.fn(),
      getChannelInviteMembershipEvents: jest
        .fn()
        .mockResolvedValue({
          events: [],
          newestEventId: null,
          truncated: false,
        }),
    };
    const membership = { record: jest.fn().mockResolvedValue(undefined) };
    const support = { createAudienceSnapshotSafely: jest.fn() };
    const attribution = {
      buildInviteAttributionMaps: jest.fn().mockResolvedValue(emptyMaps),
    };
    const service = new TelegramInviteLinksAutoSyncService(
      prisma as never,
      access as never,
      mtproto as never,
      attribution as never,
      membership as never,
      support as never,
    );
    Object.assign(service, { budget });
    return {
      prisma,
      access,
      mtproto,
      attribution,
      service,
      catalog,
      membership,
      support,
    };
  }
  const row = (url: string, telegramChannelId = 'channel-a'): CatalogRow => ({
    url,
    telegramChannelId,
  });

  it('logs the timed-out request when no account completed the read', async () => {
    const { mtproto, service } = setup([channel('channel-a')], []);
    mtproto.getAllChannelInviteLinks.mockResolvedValueOnce({
      ...remote([['seen']], 'PARTIAL_ADMINS'),
      warnings: ['INVITE_READ_TIMEOUT: Telegram exported chat invites request timed out.'],
    });
    const warn = jest.spyOn((service as never as { logger: { warn: (message: string) => void } }).logger, 'warn').mockImplementation();
    await service.syncWorkspace('workspace-1').catch(() => undefined);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Telegram exported chat invites request timed out'));
  });

  it('keeps the request queue current and leaves it alone when Telegram did not return it', async () => {
    const { prisma, mtproto, service, support } = setup(
      [channel('channel-a')],
      [],
    );
    mtproto.getAllChannelInviteLinks.mockResolvedValue({
      ...remote([['known']]),
      pendingJoinRequestsCount: 1646,
    });
    await service.syncWorkspace('workspace-1');
    expect(prisma.telegramChannel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'channel-a',
          workspaceId: 'workspace-1',
        }) as unknown,
        data: {
          pendingJoinRequestsCount: 1646,
          pendingJoinRequestsVerified: true,
        },
      }),
    );
    expect(support.createAudienceSnapshotSafely).toHaveBeenCalledTimes(1);

    // The number is already stored, so nothing changed and no point is added.
    prisma.telegramChannel.updateMany.mockResolvedValue({ count: 0 });
    await service.syncWorkspace('workspace-1');
    expect(support.createAudienceSnapshotSafely).toHaveBeenCalledTimes(1);

    const unread = setup([channel('channel-a')], []);
    unread.mtproto.getAllChannelInviteLinks.mockResolvedValue({
      ...remote([['known']]),
      pendingJoinRequestsCount: null,
    });
    await unread.service.syncWorkspace('workspace-1');
    for (const [{ data }] of unread.prisma.telegramChannel.updateMany.mock.calls)
      expect(data).not.toHaveProperty('pendingJoinRequestsCount');
    expect(unread.support.createAudienceSnapshotSafely).not.toHaveBeenCalled();
  });

  it.each([
    ['fails', new Error('CHANNEL_PRIVATE')],
    ['is rate limited', new Error('FLOOD_WAIT_300')],
    ['sees only own links', remote([['own']], 'PARTIAL_ADMINS')],
  ])('reads the other administrators when the first %s', async (_case, first) => {
    const { service, access, mtproto, catalog } = setup([channel('channel-a')], []);
    access.connectedAccount.mockImplementation(
      (_w: string, _c: string, id: string) => Promise.resolve({ id }),
    );
    access.accountCredentials.mockImplementation((account: unknown) => account);
    access.sourcesForChannel.mockResolvedValue(
      ['account-1', 'broken', 'account-2'].map((sourceId) => ({
        sourceId,
        role: 'ADMIN',
        sourceType: 'MTPROTO',
        permissions: { canManageInviteLinks: true },
      })),
    );
    mtproto.getAllChannelInviteLinks.mockImplementation(({ id }: { id: string }) => {
      if (id === 'account-2')
        return Promise.resolve(remote([['other']], 'PARTIAL_ADMINS'));
      return id === 'broken' || first instanceof Error
        ? Promise.reject(first instanceof Error ? first : new Error('broken'))
        : Promise.resolve(first);
    });
    await service.syncWorkspace('workspace-1').catch(() => undefined);
    expect(catalog.map(({ url }) => url)).toEqual([
      ...(first instanceof Error ? [] : ['https://t.me/+own']),
      'https://t.me/+other',
    ]);
  });

  it('discovers links through a connected publishing account', async () => {
    const { service, access, mtproto } = setup([channel('channel-a')], []);
    access.connectedAccount.mockResolvedValue({ id: 'account-1', mtprotoPublishingEnabled: true });
    const result = await service.syncWorkspace('workspace-1');
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(1);
    expect(result.details).toMatchObject({ complete: 1, failed: 0 });
  });

  it('adds only links the catalog does not have, as Telegram reports them', async () => {
    const { prisma, access, mtproto, attribution, service, catalog } = setup(
      [channel('channel-a', cutoff)],
      [row('https://t.me/+known'), row('https://t.me/joinchat/legacy')],
    );

    const result = await service.syncWorkspace('workspace-1');

    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: await inviteLinkAutoSyncChannelWhere(
          prisma as never,
          'workspace-1',
        ),
      }),
    );
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledWith(
      expect.objectContaining({ createdFrom: cutoff }),
    );
    // The legacy joinchat row is the same link and is not duplicated.
    expect(catalog.map(({ url }) => url)).toEqual([
      'https://t.me/+known',
      'https://t.me/joinchat/legacy',
      'https://t.me/+fresh',
    ]);
    expect(catalog[2]).toMatchObject({
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-a',
      name: 'External fresh',
      createsJoinRequest: true,
      joinedCount: 3,
      requestedCount: 2,
      adCampaignId: null,
      creatorTelegramUserId: '501',
      creatorMatchSource: TelegramInviteLinkCreatorMatchSource.UNRESOLVED,
    });
    expect(attribution.buildInviteAttributionMaps).toHaveBeenCalledTimes(1);
    // Stored access records choose the account; no live access check shares
    // a deadline with a publishing transport.
    expect(access.bestMtprotoAccountId).toHaveBeenCalledWith(
      'workspace-1',
      'channel-a',
      TelegramChannelDataType.INVITE_LINKS,
    );
    expect(access.connectedAccount).toHaveBeenCalledWith(
      'workspace-1',
      'channel-a',
      'account-1',
    );
    expect(access.verifiedSyncAccount).not.toHaveBeenCalled();
    expect(mtproto.getPublicChannelInfo).not.toHaveBeenCalled();
    expect(result.details).toEqual({
      channels: 1,
      selected: 1,
      remaining: 0,
      withoutLink: 0,
      complete: 1,
      partial: 0,
      deferred: 0,
      failed: 0,
      imported: 1,
    });
  });

  it('discovers links of a public channel known only by username through the same path', async () => {
    const publicChannel = {
      ...channel('channel-pub'),
      username: 'public_test',
      telegramChatId: null as unknown as string,
      telegramAccessHash: null as unknown as string,
    };
    const { prisma, access, mtproto, service, catalog, membership } = setup(
      [publicChannel],
      [],
    );
    // The real mapper, so a change to how a username-only channel is
    // referenced breaks this test.
    access.mtprotoChannelReference.mockImplementation(
      (
        value: Parameters<
          TelegramChannelAccessService['mtprotoChannelReference']
        >[0],
      ) =>
        TelegramChannelAccessService.prototype.mtprotoChannelReference.call(
          undefined,
          value,
        ),
    );

    const result = await service.syncWorkspace('workspace-1');

    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: {
          username: 'public_test',
          telegramChatId: null,
          inviteLink: null,
          telegramAccessHash: null,
        },
      }),
    );
    // Eligibility never depends on a chat id, access hash or username.
    const where = JSON.stringify(
      await inviteLinkAutoSyncChannelWhere(prisma as never, 'workspace-1'),
    );
    for (const field of ['username', 'telegramChatId', 'telegramAccessHash']) {
      expect(where).not.toContain(field);
    }
    expect(catalog.map(({ telegramChannelId }) => telegramChannelId)).toEqual([
      'channel-pub',
      'channel-pub',
      'channel-pub',
    ]);
    expect(membership.record).toHaveBeenCalled();
    expect(result.details).toMatchObject({ complete: 1, imported: 3 });
  });

  it('writes nothing and builds no attribution when every link is already known', async () => {
    const { prisma, attribution, service } = setup(
      [channel('channel-a')],
      [
        row('https://t.me/+known'),
        row('https://t.me/+legacy'),
        row('https://t.me/+fresh'),
      ],
    );

    const result = await service.syncWorkspace('workspace-1');

    expect(prisma.telegramInviteLink.createMany).not.toHaveBeenCalled();
    expect(attribution.buildInviteAttributionMaps).not.toHaveBeenCalled();
    expect(result.summary).toBe(
      'Checked invite links of 1/1 channels; 0 new links.',
    );
  });

  it('leaves a row created concurrently after the catalog check untouched', async () => {
    const { prisma, service, catalog } = setup(
      [channel('channel-a')],
      [row('https://t.me/+known'), row('https://t.me/+legacy')],
    );
    const live: CatalogRow = {
      ...row('https://t.me/+fresh'),
      joinedCount: 1,
      requestedCount: 0,
      adCampaignId: 'campaign-1',
    };
    // Registration saves the link between the lookup and the insert.
    const lookup = prisma.telegramInviteLink.findMany.getMockImplementation()!;
    prisma.telegramInviteLink.findMany.mockImplementationOnce(async (args) => {
      const known = await lookup(args);
      catalog.push(live);
      return known;
    });

    const result = await service.syncWorkspace('workspace-1');

    expect(catalog.filter(({ url }) => url === live.url)).toEqual([
      {
        ...row('https://t.me/+fresh'),
        joinedCount: 1,
        requestedCount: 0,
        adCampaignId: 'campaign-1',
      },
    ]);
    expect(result.summary).toBe(
      'Checked invite links of 1/1 channels; 0 new links.',
    );
  });

  it('skips a channel without an invite-capable account instead of using a posting account', async () => {
    const { access, mtproto, service } = setup([channel('channel-a')], []);
    access.bestMtprotoAccountId.mockResolvedValueOnce(undefined);

    await expect(service.syncWorkspace('workspace-1')).rejects.toThrow(
      'Invite-link discovery incomplete. Checked invite links of 0/1 channels; 0 new links, 1 failed.',
    );
    expect(access.connectedAccount).not.toHaveBeenCalled();
    expect(mtproto.getAllChannelInviteLinks).not.toHaveBeenCalled();
  });

  it('keeps links from a partial read and reports the degraded coverage', async () => {
    const { mtproto, service, catalog } = setup(
      [channel('partial'), channel('complete')],
      [],
    );
    mtproto.getAllChannelInviteLinks
      .mockResolvedValueOnce(remote([['seen']], 'PARTIAL_ADMINS'))
      .mockResolvedValueOnce(remote([], 'ALL_ADMINS'));

    const result = await service.syncWorkspace('workspace-1');

    expect(catalog.map(({ url }) => url)).toEqual(['https://t.me/+seen']);
    expect(result.summary).toBe(
      'Checked invite links of 1/2 channels; 1 new links, 1 partial.',
    );
  });

  it('fails the run when no channel could be read completely', async () => {
    const { mtproto, service, catalog } = setup([channel('partial')], []);
    mtproto.getAllChannelInviteLinks.mockResolvedValueOnce(
      remote([], 'PARTIAL_ADMINS'),
    );

    await expect(service.syncWorkspace('workspace-1')).rejects.toThrow(
      'Checked invite links of 0/1 channels; 0 new links, 1 partial.',
    );
    expect(catalog).toEqual([]);
  });

  it('continues with the next channel when one channel cannot be read', async () => {
    const { mtproto, service, catalog } = setup(
      [channel('expired-session'), channel('ok')],
      [],
    );
    mtproto.getAllChannelInviteLinks.mockRejectedValueOnce(
      new Error('AUTH_KEY_UNREGISTERED'),
    );

    const result = await service.syncWorkspace('workspace-1');

    expect(catalog).toHaveLength(3);
    expect(result.summary).toBe(
      'Checked invite links of 1/2 channels; 3 new links, 1 failed.',
    );
  });

  it('makes no Telegram calls when no channel is eligible', async () => {
    const { mtproto, service } = setup([], []);
    const wakeKeys: string[] = [];
    const onWake = (key: string) => wakeKeys.push(key);
    scheduledTaskWakeNotifier.on('changed', onWake);

    const result = await service
      .syncWorkspace('workspace-1')
      .finally(() => scheduledTaskWakeNotifier.off('changed', onWake));

    expect(mtproto.getAllChannelInviteLinks).not.toHaveBeenCalled();
    // A stale armed config asks the scheduler to re-evaluate (and disarm).
    expect(wakeKeys).toEqual(['workspace-auto-sync:workspace-1']);
    expect(result.summary).toBe(
      'Checked invite links of 0/0 channels; 0 new links.',
    );
  });

  it('does nothing while the rollout flag is off', async () => {
    process.env.INVITE_LINKS_DISCOVERY_ENABLED = 'false';
    const { prisma, mtproto, service } = setup([channel('channel-a')], []);

    const result = await service.syncWorkspace('workspace-1');

    expect(prisma.telegramChannel.findMany).not.toHaveBeenCalled();
    expect(mtproto.getAllChannelInviteLinks).not.toHaveBeenCalled();
    expect(result.summary).toBe('Invite-link discovery is switched off.');
  });

  it('defers an account after FLOOD_WAIT until the wait is over', async () => {
    let now = Date.parse('2026-12-10T10:00:00.000Z');
    const budget = new InviteLinkDiscoveryBudget(
      { ...INVITE_DISCOVERY_LIMITS, minCallGapMs: 0 },
      () => now,
      () => Promise.resolve(),
    );
    const { mtproto, service } = setup(
      [channel('first'), channel('second'), channel('third')],
      [],
      budget,
    );
    mtproto.getAllChannelInviteLinks.mockRejectedValueOnce(
      Object.assign(new Error('FLOOD_WAIT_120'), { seconds: 120 }),
    );

    const first = await service.syncWorkspace('workspace-1');
    // The rate limit is not a failure, and the account is not called again.
    expect(first.summary).toBe(
      'Checked invite links of 0/3 channels; 0 new links, 3 deferred by rate limit.',
    );
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(1);

    now += 119_000;
    await service.syncWorkspace('workspace-1');
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(1);

    now += 2_000;
    const resumed = await service.syncWorkspace('workspace-1');
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(4);
    expect(resumed.summary).toBe(
      'Checked invite links of 3/3 channels; 9 new links.',
    );
  });

  it('defers an account whose partial read reports FLOOD_WAIT', async () => {
    const { mtproto, service } = setup([channel('a'), channel('b')], []);
    mtproto.getAllChannelInviteLinks.mockResolvedValueOnce({
      ...remote([['seen']], 'PARTIAL_ADMINS'),
      warnings: ['Revoked links: FLOOD_WAIT_30'],
    });

    const result = await service.syncWorkspace('workspace-1');

    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(1);
    expect(mtproto.getChannelInviteMembershipEvents).not.toHaveBeenCalled();
    expect(result.summary).toBe(
      'Checked invite links of 0/2 channels; 1 new links, 2 deferred by rate limit.',
    );
  });

  it('settles a timed out channel as partial and skips that account for the rest of the batch', async () => {
    const first = channel('a');
    const second = channel('b');
    const { mtproto, service, catalog } = setup([first, second], []);
    mtproto.getAllChannelInviteLinks.mockResolvedValueOnce({
      ...remote([['seen']], 'PARTIAL_ADMINS'), warnings: ['INVITE_READ_TIMEOUT'],
    });

    const result = await service.syncWorkspace('workspace-1');
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(1);
    expect(mtproto.getChannelInviteMembershipEvents).not.toHaveBeenCalled();
    expect(catalog.map(({ url }) => url)).toEqual(['https://t.me/+seen']);
    expect(result.details).toMatchObject({ partial: 1, deferred: 1, remaining: 1 });
    expect(first.inviteDiscoveryCheckedAt).toBeInstanceOf(Date);
    expect(second.inviteDiscoveryCheckedAt).toBeNull();
  });

  it.each(['FLOOD_WAIT_30', 'INVITE_READ_TIMEOUT'])(
    'keeps links but skips membership when the other administrator reports %s',
    async (warning) => {
      const { access, mtproto, service, catalog } = setup([channel('a')], []);
      access.sourcesForChannel.mockResolvedValue([{
        sourceId: 'account-2', role: 'ADMIN', sourceType: 'MTPROTO',
        permissions: { canManageInviteLinks: true },
      }]);
      mtproto.getAllChannelInviteLinks
        .mockRejectedValueOnce(new Error('CHANNEL_PRIVATE'))
        .mockResolvedValueOnce({ ...remote([['seen']], 'PARTIAL_ADMINS'), warnings: [warning] });

      const run = service.syncWorkspace('workspace-1');
      if (warning === 'INVITE_READ_TIMEOUT') {
        await expect(run).rejects.toThrow('1 partial');
      } else {
        await expect(run).resolves.toMatchObject({ details: { deferred: 1 } });
      }

      expect(catalog.map(({ url }) => url)).toEqual(['https://t.me/+seen']);
      expect(mtproto.getChannelInviteMembershipEvents).not.toHaveBeenCalled();
    },
  );

  it('reads at most one batch and continues the pass after a pause, so every channel is read once', async () => {
    let now = Date.now();
    const budget = new InviteLinkDiscoveryBudget(
      { ...INVITE_DISCOVERY_LIMITS, maxChannelsPerRun: 2, minCallGapMs: 0 },
      () => now,
      () => Promise.resolve(),
    );
    const { mtproto, service } = setup(
      [channel('a'), channel('b'), channel('c')],
      [],
      budget,
    );
    mtproto.getAllChannelInviteLinks.mockResolvedValue(remote([]));

    const first = await service.syncWorkspace('workspace-1');
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(2);
    expect(first.details).toMatchObject({
      channels: 3,
      selected: 2,
      remaining: 1,
    });
    expect(first.continueAfterMs).toBeGreaterThanOrEqual(10 * 60 * 1000);

    // An early restart/trigger reads nothing and asks for the rest of the pause.
    const early = await service.syncWorkspace('workspace-1');
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(2);
    expect(early.continueAfterMs).toBeGreaterThan(0);
    expect(early.continueAfterMs).toBeLessThanOrEqual(10 * 60 * 1000);
    now += 10 * 60 * 1000;

    // The cursor is stored on the channels, so a restart finishes the pass.
    const second = await service.syncWorkspace('workspace-1');
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(3);
    expect(second.continueAfterMs).toBeUndefined();

    // The pass is done: another run within the day reads nothing.
    await service.syncWorkspace('workspace-1');
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(3);
  });

  it('keeps rate-limited channels due and delays the continuation past the FLOOD_WAIT', async () => {
    const now = Date.now();
    const budget = new InviteLinkDiscoveryBudget(
      { ...INVITE_DISCOVERY_LIMITS, minCallGapMs: 0 },
      () => now,
      () => Promise.resolve(),
    );
    const { mtproto, service } = setup([channel('a'), channel('b')], [], budget);
    mtproto.getAllChannelInviteLinks.mockRejectedValueOnce(
      Object.assign(new Error('FLOOD_WAIT_1800'), { seconds: 1800 }),
    );

    const result = await service.syncWorkspace('workspace-1');

    expect(result.details).toMatchObject({ remaining: 2, deferred: 2 });
    expect(result.continueAfterMs).toBe(1_800_000);
  });

  it('selects channels by an invite-capable source on a connected account', async () => {
    const prisma = {
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]),
      },
    };

    const where = await inviteLinkAutoSyncChannelWhere(
      prisma as never,
      'workspace-1',
    );

    expect(prisma.telegramUserAccountIntegration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          status: 'connected',
        }) as unknown,
      }),
    );
    expect(where).toMatchObject({
      archivedAt: null,
      autoSyncEnabled: true,
      syncIncludeInviteLinks: true,
      sourceAccesses: {
        some: {
          sourceType: 'MTPROTO',
          canManageInviteLinks: true,
          sourceId: { in: ['a1', 'a2'] },
        },
      },
    });
  });

  it('records admin-log joins and leaves of each channel after discovering links', async () => {
    const { prisma, mtproto, membership, service } = setup(
      [channel('channel-a')],
      [],
    );
    const events = [
      {
        kind: 'join',
        eventId: '1',
        userId: '10',
        at: new Date(),
        link: 'https://t.me/+fresh',
      },
    ];
    mtproto.getChannelInviteMembershipEvents.mockResolvedValue({
      events,
      newestEventId: '7',
      truncated: false,
    });

    await service.syncWorkspace('workspace-1');

    expect(mtproto.getChannelInviteMembershipEvents).toHaveBeenCalledTimes(1);
    expect(prisma.telegramChannel.updateMany).toHaveBeenCalledWith({
      where: { id: 'channel-a', workspaceId: 'workspace-1' },
      data: { inviteMembershipLastEventId: 7n },
    });
    expect(membership.record).toHaveBeenCalledWith(
      'workspace-1',
      'channel-a',
      events,
    );
  });

  it('reports unattributed joins in the result and diagnostic log without URLs', async () => {
    const { mtproto, membership, service } = setup([channel('channel-a')], []);
    mtproto.getChannelInviteMembershipEvents.mockResolvedValue({
      events: [], newestEventId: '7', truncated: false,
      diagnostics: { pages: 2, events: 101, actions: { ChannelAdminLogEventActionParticipantJoinByRequest: 101 } },
    });
    membership.record.mockResolvedValue({ withoutLink: 1, shortened: 2, unknown: 3, saved: 4 });
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => {});
    const result = await service.syncWorkspace('workspace-1');
    expect(result.summary).toContain('1 without link');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ChannelAdminLogEventActionParticipantJoinByRequest'));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('https://');
  });

  it('does not log a successful empty journal read as a warning', async () => {
    const { mtproto, membership, service } = setup([channel('channel-a')], []);
    mtproto.getChannelInviteMembershipEvents.mockResolvedValue({
      events: [], newestEventId: null, truncated: false,
      diagnostics: { pages: 1, events: 0, actions: {} },
    });
    membership.record.mockResolvedValue({ withoutLink: 0, shortened: 0, unknown: 0, saved: 0 });
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => {});
    await service.syncWorkspace('workspace-1');
    expect(warn).not.toHaveBeenCalled();
  });

  it('does not move the saved position when the read was cut short, and records what it read', async () => {
    const { prisma, mtproto, membership, service } = setup(
      [channel('channel-a')],
      [],
    );
    mtproto.getChannelInviteMembershipEvents.mockResolvedValue({
      events: [{ kind: 'leave', eventId: '9', userId: '1', at: new Date() }],
      newestEventId: '9',
      truncated: true,
    });
    await service.syncWorkspace('workspace-1');
    expect(membership.record).toHaveBeenCalledTimes(1);
    expect(prisma.telegramChannel.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: { inviteMembershipLastEventId: expect.anything() },
      }),
    );
  });

  it('continues reading other channels if a deleted channel rejects a membership write', async () => {
    const { prisma, mtproto, membership, service } = setup([channel('channel-a'), channel('channel-b')], []);
    mtproto.getChannelInviteMembershipEvents.mockResolvedValue({
      events: [], newestEventId: '9', truncated: false,
      diagnostics: { pages: 1, events: 0, actions: {} },
    });
    membership.record.mockRejectedValueOnce(new Error('foreign key constraint')).mockResolvedValueOnce({ withoutLink: 0, shortened: 0, unknown: 0, saved: 0 });
    await service.syncWorkspace('workspace-1');
    expect(membership.record).toHaveBeenCalledTimes(2);
    expect(prisma.telegramChannel.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'channel-a', workspaceId: 'workspace-1' }, data: { inviteMembershipLastEventId: 9n } }));
    expect(prisma.telegramChannel.updateMany).toHaveBeenCalledWith({ where: { id: 'channel-b', workspaceId: 'workspace-1' }, data: { inviteMembershipLastEventId: 9n } });
  });

  it('resumes after the saved position', async () => {
    const saved = { ...channel('channel-a'), inviteMembershipLastEventId: 41n };
    const { mtproto, service } = setup([saved], []);
    await service.syncWorkspace('workspace-1');
    expect(mtproto.getChannelInviteMembershipEvents).toHaveBeenCalledWith(
      expect.objectContaining({ minEventId: '41' }),
    );
  });

  it('keeps the run successful when the admin log cannot be read', async () => {
    const { prisma, mtproto, membership, service } = setup(
      [channel('channel-a')],
      [],
    );
    mtproto.getChannelInviteMembershipEvents.mockRejectedValue(
      new Error('CHAT_ADMIN_REQUIRED'),
    );

    const result = await service.syncWorkspace('workspace-1');

    expect(membership.record).not.toHaveBeenCalled();
    expect(prisma.telegramChannel.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: { inviteMembershipLastEventId: expect.anything() },
      }),
    );
    expect(result.details).toMatchObject({ complete: 1, failed: 0 });
  });

  it('does not reuse an account in this pass after membership read times out', async () => {
    const { mtproto, service } = setup([channel('channel-a'), channel('channel-b')], []);
    mtproto.getChannelInviteMembershipEvents.mockRejectedValue(new Error('Telegram admin log read timed out'));
    await service.syncWorkspace('workspace-1');
    expect(mtproto.getAllChannelInviteLinks).toHaveBeenCalledTimes(1);
    expect(mtproto.getChannelInviteMembershipEvents).toHaveBeenCalledTimes(1);
  });
});
