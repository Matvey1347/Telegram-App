import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramInviteLinksAutoSyncService } from './telegram-invite-links-auto-sync.service';
import { TelegramInviteMembershipService } from '../telegram-channels/telegram-invite-membership.service';
import {
  INVITE_DISCOVERY_LIMITS,
  InviteLinkDiscoveryBudget,
} from './invite-link-discovery-budget';

// Explicit opt-in only: a disposable, fully migrated localhost database.
const connectionString = process.env.INVITE_LINKS_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Invite-link discovery with real PostgreSQL', () => {
  let db: PrismaClient;
  let concurrent: PrismaClient;
  let workspaceId: string;
  let channelId: string;
  let accountId: string;
  const flag = process.env.INVITE_LINKS_DISCOVERY_ENABLED;

  const remoteLink = (code: string, usage: number, requested: number) => ({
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
    usage,
    requested,
    requestNeeded: requested > 0,
    permanent: false,
    revoked: false,
  });

  function service(prisma: PrismaClient, accountPublishing = false) {
    const instance = new TelegramInviteLinksAutoSyncService(
      prisma as never,
      {
        bestMtprotoAccountId: () => Promise.resolve(accountId),
        connectedAccount: () => Promise.resolve({ id: accountId, mtprotoPublishingEnabled: accountPublishing }),
        accountCredentials: () => ({}),
        mtprotoChannelReference: () => ({}),
      } as never,
      {
        // Telegram reports stale exported counters for the known link.
        getAllChannelInviteLinks: () =>
          Promise.resolve({
            scope: 'ALL_ADMINS',
            links: [remoteLink('known', 3, 12), remoteLink('fresh', 5, 7)],
            warnings: [],
          }),
        getChannelInviteMembershipEvents: () =>
          Promise.resolve({ events: [], newestEventId: null, truncated: false }),
      } as never,
      {
        buildInviteAttributionMaps: () =>
          Promise.resolve({
            memberByTelegramUserId: new Map(),
            memberByMtprotoUsername: new Map(),
            memberByUsername: new Map(),
          }),
      } as never,
      { record: () => Promise.resolve() } as never,
      { createAudienceSnapshotSafely: () => Promise.resolve() } as never,
    );
    Object.assign(instance, {
      budget: new InviteLinkDiscoveryBudget(
        { ...INVITE_DISCOVERY_LIMITS, minCallGapMs: 0 },
        Date.now,
        () => Promise.resolve(),
      ),
    });
    return instance;
  }

  const counters = (url: string) =>
    db.telegramInviteLink.findMany({
      where: { workspaceId, telegramChannelId: channelId, url },
      select: { joinedCount: true, requestedCount: true, name: true },
    });

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !['postgresql:', 'postgres:'].includes(target.protocol)
    ) {
      throw new Error(
        'Invite-link PostgreSQL tests require an explicitly configured localhost database',
      );
    }
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    concurrent = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), concurrent.$connect()]);
    process.env.INVITE_LINKS_DISCOVERY_ENABLED = 'true';
  });

  beforeEach(async () => {
    const fixture = randomUUID();
    workspaceId = (
      await db.workspace.create({ data: { name: `Invite fixture ${fixture}` } })
    ).id;
    channelId = (
      await db.telegramChannel.create({
        data: { workspaceId, title: 'Invite fixture channel' },
      })
    ).id;
    accountId = (
      await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          label: 'Invite fixture account',
          apiId: '1',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
          status: 'connected',
          mtprotoPublishingEnabled: false,
          sessionEncrypted: 'fixture',
          sessionIv: 'fixture',
          sessionAuthTag: 'fixture',
        },
      })
    ).id;
    await db.telegramChannelSourceAccess.create({
      data: {
        workspaceId,
        channelId,
        sourceId: accountId,
        sourceType: 'MTPROTO',
        role: 'ADMIN',
        canManageInviteLinks: true,
      },
    });
    // A link already tracked with live counters.
    await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        name: 'Live known',
        url: 'https://t.me/+known',
        joinedCount: 8,
        requestedCount: 2,
      },
    });
  });

  afterEach(async () => {
    if (workspaceId) {
      await db.telegramInviteLinkMember.deleteMany({ where: { workspaceId } });
      await db.telegramInviteLink.deleteMany({ where: { workspaceId } });
      await db.telegramChannelSourceAccess.deleteMany({
        where: { workspaceId },
      });
      await db.telegramChannel.deleteMany({ where: { workspaceId } });
      await db.telegramUserAccountIntegration.deleteMany({
        where: { workspaceId },
      });
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    }
  });

  it('stores unknown joins and their departures once across journal replays', async () => {
    const ledger = new TelegramInviteMembershipService(db as never);
    const at = new Date('2026-12-26T16:30:00Z');
    const events = [
      { kind: 'join' as const, eventId: '100', userId: '101', at, link: null, source: 'request' as const },
      { kind: 'join' as const, eventId: '101', userId: '102', at, link: 'https://t.me/+unknown', source: 'link' as const },
      { kind: 'leave' as const, eventId: '102', userId: '101', at },
    ];
    await ledger.record(workspaceId, channelId, events);
    await ledger.record(workspaceId, channelId, events);
    const rows = await db.telegramInviteLinkMember.findMany({ where: { workspaceId }, orderBy: { joinEventId: 'asc' } });
    expect(rows.map((row) => [row.inviteLinkId, row.leftEventId])).toEqual([[null, 102n], [null, null]]);
  });

  it('updates an unknown full link on replay and removes members when their channel is deleted', async () => {
    const ledger = new TelegramInviteMembershipService(db as never);
    const at = new Date('2026-12-26T16:30:00Z');
    const events = [
      { kind: 'join' as const, eventId: '200', userId: '200', at, link: 'https://t.me/+later', source: 'link' as const },
      { kind: 'join' as const, eventId: '201', userId: '201', at, link: null, source: 'request' as const },
    ];
    await ledger.record(workspaceId, channelId, events);
    const link = await db.telegramInviteLink.create({ data: { workspaceId, telegramChannelId: channelId, name: 'Later', url: 'https://t.me/+later' } });
    await ledger.record(workspaceId, channelId, events);
    expect(await db.telegramInviteLinkMember.findFirst({ where: { workspaceId, joinEventId: 200n } })).toMatchObject({ inviteLinkId: link.id });
    await db.telegramChannel.delete({ where: { id: channelId } });
    expect(await db.telegramInviteLinkMember.count({ where: { workspaceId } })).toBe(0);
  });

  afterAll(async () => {
    process.env.INVITE_LINKS_DISCOVERY_ENABLED = flag;
    if (flag === undefined) delete process.env.INVITE_LINKS_DISCOVERY_ENABLED;
    await Promise.all([db?.$disconnect(), concurrent?.$disconnect()]);
  });

  it('inserts only the new link and never rewrites live counters', async () => {
    const result = await service(db).syncWorkspace(workspaceId);

    expect(result.summary).toBe(
      'Checked invite links of 1/1 channels; 1 new links.',
    );
    expect(await counters('https://t.me/+known')).toEqual([
      { joinedCount: 8, requestedCount: 2, name: 'Live known' },
    ]);
    expect(await counters('https://t.me/+fresh')).toEqual([
      { joinedCount: 5, requestedCount: 7, name: 'External fresh' },
    ]);
  });

  it('discovers links when the connected account is used for publication', async () => {
    await db.telegramUserAccountIntegration.update({ where: { id: accountId }, data: { mtprotoPublishingEnabled: true } });
    await db.telegramChannelSourceAccess.updateMany({ where: { workspaceId, channelId, sourceId: accountId }, data: { role: 'OWNER' } });
    const result = await service(db, true).syncWorkspace(workspaceId);
    expect(result.details).toMatchObject({ complete: 1, failed: 0 });
    expect(await counters('https://t.me/+fresh')).toHaveLength(1);
  });

  it('leaves a row inserted by another connection after the lookup untouched', async () => {
    // Registration saves the same link between discovery's lookup and insert.
    const racing = new Proxy(db, {
      get(target, property, receiver) {
        if (property !== 'telegramInviteLink') {
          return Reflect.get(target, property, receiver) as unknown;
        }
        return {
          findMany: async (
            args: Parameters<typeof db.telegramInviteLink.findMany>[0],
          ) => {
            const known = await target.telegramInviteLink.findMany(args);
            await concurrent.telegramInviteLink.create({
              data: {
                workspaceId,
                telegramChannelId: channelId,
                name: 'Live fresh',
                url: 'https://t.me/+fresh',
                joinedCount: 1,
                requestedCount: 0,
              },
            });
            return known;
          },
          createMany: (
            args: Parameters<typeof db.telegramInviteLink.createMany>[0],
          ) => target.telegramInviteLink.createMany(args),
        };
      },
    });

    const result = await service(racing).syncWorkspace(workspaceId);

    expect(result.summary).toBe(
      'Checked invite links of 1/1 channels; 0 new links.',
    );
    expect(await counters('https://t.me/+fresh')).toEqual([
      { joinedCount: 1, requestedCount: 0, name: 'Live fresh' },
    ]);
    expect(await counters('https://t.me/+known')).toEqual([
      { joinedCount: 8, requestedCount: 2, name: 'Live known' },
    ]);
  });

  it('does not select a channel whose only account lacks invite rights', async () => {
    await db.telegramChannelSourceAccess.updateMany({
      where: { workspaceId },
      data: { canManageInviteLinks: false },
    });

    const result = await service(db).syncWorkspace(workspaceId);

    expect(result.summary).toBe(
      'Checked invite links of 0/0 channels; 0 new links.',
    );
    expect(await counters('https://t.me/+fresh')).toEqual([]);
  });
});
