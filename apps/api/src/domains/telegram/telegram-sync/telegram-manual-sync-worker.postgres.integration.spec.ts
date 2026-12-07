import { randomInt, randomUUID } from 'node:crypto';
import {
  PrismaClient,
  type TelegramUserAccountIntegration,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { ResolvedTelegramEntity } from '@api/telegram/shared/imports/telegram-import.helpers';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { TelegramChannelsSupportService } from '../telegram-channels/telegram-channels-support.service';
import { TelegramBroadcastStatsService } from '../telegram-channels/telegram-broadcast-stats.service';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { TelegramInviteSyncService } from '../telegram-channels/telegram-invite-sync.service';
import {
  readPublicInfoObservationIdentity,
  publicInfoObservationClock,
} from '../telegram-channels/telegram-public-info-observation';
import { TelegramChannelHistoricalSyncService } from '../telegram-channels/telegram-channel-historical-sync.service';
import {
  admitManualSync,
  cancelManualSync,
} from './telegram-manual-sync-operation.store';
import { TelegramManualSyncWorker } from './telegram-manual-sync-worker.service';
import { TelegramManualSyncOperationsService } from './telegram-manual-sync-operations.service';
import { TelegramManualSyncOperationsController } from './telegram-manual-sync-operations.controller';
import { WorkspaceService } from '../../../common/workspace.service';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { Test } from '@nestjs/testing';
import { ConflictException, ValidationPipe, type ExecutionContext } from '@nestjs/common';
import request from 'supertest';
import type { TelegramManualSyncOperation } from '@telegram-system/shared';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Manual synchronization effects on PostgreSQL', () => {
  let db: PrismaClient;
  let other: PrismaClient;
  let workspaceId: string;
  let actorUserId: string;
  let teammateId: string;
  let channelId: string;
  let account: TelegramUserAccountIntegration;
  let chatId: string;
  let username: string;

  beforeAll(async () => {
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Local PostgreSQL only');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    other = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await Promise.all([db.$connect(), other.$connect()]);
  });

  beforeEach(async () => {
    const key = randomUUID();
    actorUserId = (
      await db.user.create({
        data: {
          email: `sync-${key}@example.invalid`,
          name: 'Fixture',
          passwordHash: 'fixture',
        },
      })
    ).id;
    teammateId = (
      await db.user.create({
        data: {
          email: `sync-other-${key}@example.invalid`,
          name: 'Fixture',
          passwordHash: 'fixture',
        },
      })
    ).id;
    workspaceId = (await db.workspace.create({ data: { name: key } })).id;
    await db.workspaceMember.createMany({
      data: [
        { workspaceId, userId: actorUserId, role: 'owner' },
        { workspaceId, userId: teammateId, role: 'owner' },
      ],
    });
    chatId = String(randomInt(100000000, 999999999));
    username = `fixture_${key.replaceAll('-', '').slice(0, 10)}`;
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Original',
          telegramChatId: chatId,
          username,
          currentSubscribersCount: 100,
          pendingJoinRequestsCount: 8,
          photoUrl: 'fixture-photo',
          autoSyncEnabled: false,
        },
      })
    ).id;
    account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Fixture source',
        telegramUserId: String(randomInt(10000000, 99999999)),
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
        sessionEncrypted: 'fixture',
        sessionIv: 'fixture',
        sessionAuthTag: 'fixture',
        status: 'connected',
      },
    });
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        telegramUserAccountIntegrationId: account.id,
      },
    });
    await db.telegramChannelSourceAccess.create({
      data: {
        workspaceId,
        channelId,
        sourceId: account.id,
        sourceType: 'MTPROTO',
        role: 'ADMIN',
      },
    });
  });

  afterEach(async () => {
    if (workspaceId)
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({
      where: { id: { in: [actorUserId, teammateId] } },
    });
  });
  afterAll(async () => Promise.all([db?.$disconnect(), other?.$disconnect()]));

  const scope = () => ({ workspaceId, actorUserId });
  function info(
    count: number,
    pending: number | null = 0,
  ): ResolvedTelegramEntity {
    return {
      kind: 'channel',
      telegramChatId: chatId,
      username,
      title: `Observed ${count}`,
      description: null,
      participantsCount: count,
      pendingJoinRequestsCount: pending,
      photoUrl: 'fixture-photo',
      isCreator: true,
    };
  }

  function components(
    client: PrismaClient,
    remote: jest.Mock,
    statsRemote = jest.fn(),
  ) {
    const source = new TelegramSourceAccessService(client as never);
    const mtproto = {
      getPublicChannelInfo: remote,
      getBroadcastStats: statsRemote,
    };
    const cache = new ResponseCacheService();
    const support = new TelegramChannelsSupportService(
      {} as never,
      cache,
      {} as never,
    );
    const access = new TelegramChannelAccessService(
      client as never,
      {} as never,
      mtproto as never,
      source,
      {} as never,
      {} as never,
      {} as never,
      support as never,
    );
    jest
      .spyOn(access, 'accountCredentials')
      .mockReturnValue({ apiId: '1', apiHash: 'fixture', session: 'fixture' });
    const historical = new TelegramChannelHistoricalSyncService(
      client as never,
      mtproto as never,
      source,
      support as never,
      access,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const stats = new TelegramBroadcastStatsService(
      client as never,
      mtproto as never,
      source,
      { info: jest.fn() } as never,
      support,
      access,
      {} as never,
    );
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest
        .fn()
        .mockImplementation((kind) =>
          Promise.resolve(
            kind === TelegramChannelAccessService
              ? access
              : kind === TelegramBroadcastStatsService
                ? stats
                : historical,
          ),
        ),
    };
    return {
      historical,
      access,
      source,
      cache,
      worker: new TelegramManualSyncWorker(client as never, moduleRef as never),
    };
  }

  const service = () =>
    new TelegramManualSyncOperationsService(
      db as never,
      { wake: jest.fn() } as never,
    );
  const channel = () =>
    db.telegramChannel.findUniqueOrThrow({ where: { id: channelId } });
  const attributions = () =>
    db.telegramChannelDataSource.findMany({
      where: { workspaceId, channelId },
    });

  it('rejects a delayed older observation after a newer one commits', async () => {
    let release!: (value: ResolvedTelegramEntity) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const remote = jest.fn().mockImplementation(() => {
      entered();
      return new Promise<ResolvedTelegramEntity>((resolve) => {
        release = resolve;
      });
    });
    const old = components(db, remote).historical.syncPublicChannelInfo(
      workspaceId,
      channelId,
      account,
    );
    await started;
    await new Promise((resolve) => setTimeout(resolve, 10));
    await expect(
      components(
        other,
        jest.fn().mockResolvedValue(info(250)),
      ).historical.syncPublicChannelInfo(workspaceId, channelId, account),
    ).resolves.toMatchObject({ updated: true, subscribersCount: 250 });
    release(info(120));
    await expect(old).resolves.toMatchObject({
      updated: false,
      reasonCode: 'STALE_OBSERVATION',
    });
    expect(await channel()).toMatchObject({
      currentSubscribersCount: 250,
      pendingJoinRequestsCount: 0,
    });
    expect(await attributions()).toHaveLength(1);
  });

  it('preserves a newer invite-only pending count against an older public observation', async () => {
    let release!: (value: ResolvedTelegramEntity) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const remote = jest.fn().mockImplementation(() => {
      entered();
      return new Promise<ResolvedTelegramEntity>((resolve) => {
        release = resolve;
      });
    });
    const old = components(db, remote).historical.syncPublicChannelInfo(
      workspaceId,
      channelId,
      account,
    );
    await started;
    await other.telegramChannel.update({
      where: { id: channelId },
      data: { pendingJoinRequestsCount: 31 },
    });
    release(info(250, 0));
    await expect(old).resolves.toMatchObject({
      updated: false,
      reasonCode: 'STALE_OBSERVATION',
    });
    expect(await channel()).toMatchObject({
      currentSubscribersCount: 100,
      pendingJoinRequestsCount: 31,
    });
    expect(await attributions()).toHaveLength(0);
  });

  it('fences delayed historical identity and invite queue writes after newer public sync', async () => {
    const baseline = await readPublicInfoObservationIdentity(
      db,
      workspaceId,
      channelId,
    );
    if (!baseline) throw new Error('fixture missing');
    const observedAt = await publicInfoObservationClock(db);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const { historical, access, source } = components(
      other,
      jest.fn().mockResolvedValue(info(350, 42)),
    );
    await historical.syncPublicChannelInfo(workspaceId, channelId, account);
    await expect(
      access.persistResolvedChannelIdentity(
        workspaceId,
        channelId,
        info(120, 0),
        {
          identity: baseline,
          observedAt,
          account,
        },
      ),
    ).resolves.toBeNull();
    const audience = jest.fn();
    const inviteSync = new TelegramInviteSyncService(
      db as never,
      {} as never,
      source,
      {} as never,
      { createAudienceSnapshotSafely: audience } as never,
      access,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await inviteSync.finalizeInviteLinkSync({
      workspaceId,
      channelId,
      account,
      trackedLinksRefreshed: true,
      channelObservation: {
        updatedAt: baseline.updatedAt,
        telegramChatId: baseline.telegramChatId,
        pendingJoinRequestsCount: baseline.pendingJoinRequestsCount,
      },
      remote: {
        scope: 'ALL_ADMINS',
        expectedTotalLinks: 0,
        pendingJoinRequestsCount: 0,
        admins: [],
        links: [],
        warnings: [],
      },
      importedCount: 0,
      updatedCount: 0,
      matchedMembersCount: 0,
      unresolvedCreatorsCount: 0,
      affectedCampaignIds: new Set(),
      progressStep: { current: 1, total: 1 },
    });
    expect(await channel()).toMatchObject({
      currentSubscribersCount: 350,
      pendingJoinRequestsCount: 42,
    });
    expect(audience).not.toHaveBeenCalled();
  });

  it('shares FloodWait across sibling targets and refunds a target that made no RPC', async () => {
    const secondChannel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Sibling',
        telegramChatId: String(randomInt(100000000, 999999999)),
        username: `${username}_other`,
      },
    });
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: secondChannel.id,
        telegramUserAccountIntegrationId: account.id,
      },
    });
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'WORKSPACE',
    });
    const remote = jest.fn().mockRejectedValue(new Error('FLOOD_WAIT_600'));
    const { worker } = components(other, remote);
    await expect(worker.processNext()).resolves.toBe(true);
    await expect(worker.processNext()).resolves.toBe(true);
    expect(remote).toHaveBeenCalledTimes(1);
    const targets = await db.telegramManualSyncTarget.findMany({
      where: { operationId: id },
      orderBy: { attempts: 'asc' },
    });
    expect(
      targets.map(({ attempts, status }) => ({ attempts, status })),
    ).toEqual([
      { attempts: 0, status: 'PENDING' },
      { attempts: 1, status: 'PENDING' },
    ]);
    const current = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: account.id },
    });
    expect(current.manualSyncRetryAfter!.getTime()).toBeGreaterThan(
      Date.now() + 590_000,
    );
    expect(await attributions()).toHaveLength(0);
    await expect(worker.processNext()).resolves.toBe(false);
  });

  it('verifies a genuinely linked source even before the source-access cache exists', async () => {
    await db.telegramChannelSourceAccess.deleteMany({
      where: { workspaceId, channelId },
    });
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'CHANNEL',
      channelId,
    });
    const remote = jest.fn().mockResolvedValue(info(402));
    const { worker } = components(other, remote);
    await expect(worker.processNext()).resolves.toBe(true);
    expect(await service().detail(scope(), id)).toMatchObject({
      status: 'SUCCESS',
      successful: 1,
    });
    expect(remote).toHaveBeenCalledTimes(2);
    expect(
      await db.telegramChannelSourceAccess.count({
        where: { workspaceId, channelId },
      }),
    ).toBe(1);
  });

  const statsFixture = () => ({
    raw: {},
    normalized: {
      status: 'available',
      graphs: {
        views_graph: {
          status: 'available',
          data: {
            columns: [
              ['x', 1700000000, 1700086400],
              ['views', 40, 50],
            ],
          },
        },
      },
    },
    availableFields: ['views_graph'],
    warnings: [],
  });

  it('recovers a single mixed receipt across workers with one checkpoint per section', async () => {
    const input = { clientCommandId: randomUUID(), scope: 'CHANNEL' as const, channelId, section: 'PUBLIC_INFO_AND_STATS' as const, saveSelection: true, postLimit: 61 };
    const [id, replay] = await Promise.all([admitManualSync(db as never, scope(), input), admitManualSync(other as never, scope(), input)]);
    expect(replay).toBe(id);
    expect(await channel()).toMatchObject({ syncIncludePublicInfo: true, syncIncludeChannelStats: true, syncIncludeInviteLinks: false, syncIncludeManagedPosts: false, postSyncLimit: 61 });
    await db.telegramChannel.update({ where: { id: channelId }, data: { postSyncLimit: 73 } });
    expect(await admitManualSync(other as never, scope(), input)).toBe(id);
    expect(await channel()).toMatchObject({ postSyncLimit: 73 });
    await expect(admitManualSync(other as never, scope(), { ...input, postLimit: 74 })).rejects.toBeInstanceOf(ConflictException);
    const publicRemote = jest.fn().mockResolvedValue(info(500));
    const statsRemote = jest.fn().mockResolvedValue(statsFixture());
    const first = components(db, publicRemote, statsRemote);
    const second = components(other, publicRemote, statsRemote);
    expect(await first.worker.processNext()).toBe(true);
    expect(await service().detail(scope(), id)).toMatchObject({ section: 'PUBLIC_INFO_AND_STATS', status: 'RUNNING', total: 2, completed: 1 });
    expect(await second.worker.processNext()).toBe(true);
    expect(await second.worker.processNext()).toBe(false);
    const result = await service().detail(scope(), id);
    expect(result).toMatchObject({ section: 'PUBLIC_INFO_AND_STATS', total: 2, completed: 2, active: false, saveSelection: true, postLimit: 61 });
    expect(result.targets).toEqual(expect.arrayContaining([
      expect.objectContaining({ channelId, section: 'PUBLIC_INFO', subscribersCount: 500 }),
      expect.objectContaining({ channelId, section: 'BROADCAST_STATS', pointsUpserted: 2 }),
    ]));
    expect(statsRemote).toHaveBeenCalledTimes(1);
    expect(await db.telegramChannelStatsSnapshot.count({ where: { workspaceId, telegramChannelId: channelId } })).toBe(1);
    expect(await channel()).toMatchObject({ currentSubscribersCount: 500 });
  });

  it('recovers a stats-only receipt, atomically checkpoints graph points and never executes public info', async () => {
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'CHANNEL',
      channelId,
      section: 'BROADCAST_STATS',
    });
    const publicRemote = jest.fn();
    const statsRemote = jest.fn().mockResolvedValue(statsFixture());
    const { worker, cache } = components(other, publicRemote, statsRemote);
    const key = `api:${actorUserId}:${workspaceId}:GET:/telegram-channels/${channelId}/analytics`;
    const otherKey = `api:${teammateId}:${workspaceId}:GET:/telegram-channels/${channelId}/analytics`;
    await cache.getOrSet(key, 90_000, () => Promise.resolve('old'));
    await cache.getOrSet(otherKey, 90_000, () => Promise.resolve('other-old'));
    await expect(worker.processNext()).resolves.toBe(true);
    const result = await service().detail(scope(), id);
    expect(result).toMatchObject({
      section: 'BROADCAST_STATS',
      status: 'SUCCESS',
      total: 1,
      successful: 1,
      active: false,
    });
    expect(result.targets[0]).toMatchObject({
      channelId,
      status: 'SUCCESS',
      pointsUpserted: 2,
    });
    expect(statsRemote).toHaveBeenCalledTimes(1);
    await expect(
      cache.getOrSet(key, 90_000, () => Promise.resolve('fresh')),
    ).resolves.toBe('fresh');
    await expect(
      cache.getOrSet(otherKey, 90_000, () => Promise.resolve('other-new')),
    ).resolves.toBe('other-old');
    expect(publicRemote).not.toHaveBeenCalled();
    expect(
      await db.telegramChannelStatsSnapshot.count({
        where: { workspaceId, telegramChannelId: channelId },
      }),
    ).toBe(1);
    expect(
      await db.telegramChannelStatsPoint.count({
        where: { workspaceId, telegramChannelId: channelId },
      }),
    ).toBe(2);
    expect(
      await db.telegramChannelAudienceSnapshot.count({
        where: { workspaceId, telegramChannelId: channelId },
      }),
    ).toBe(0);
    expect(await channel()).toMatchObject({ lastPublicSyncedAt: null });
    await expect(worker.processNext()).resolves.toBe(false);
  });

  it('uses an eligible alternative after denied stats read and reports partial graphs honestly', async () => {
    const alternate = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Alternate source',
        telegramUserId: String(randomInt(10000000, 99999999)),
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
        sessionEncrypted: 'fixture',
        sessionIv: 'fixture',
        sessionAuthTag: 'fixture',
        status: 'connected',
      },
    });
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        telegramUserAccountIntegrationId: alternate.id,
      },
    });
    await db.telegramChannelSourceAccess.updateMany({
      where: { workspaceId, channelId, sourceId: account.id },
      data: { canViewStats: true },
    });
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'CHANNEL',
      channelId,
      section: 'BROADCAST_STATS',
    });
    const fixture = statsFixture();
    const statsRemote = jest
      .fn()
      .mockResolvedValueOnce({
        raw: {},
        normalized: {
          status: 'no_admin_rights',
          errorCode: 'CHAT_ADMIN_REQUIRED',
        },
        availableFields: [],
        warnings: [],
      })
      .mockResolvedValueOnce({
        ...fixture,
        normalized: {
          ...fixture.normalized,
          graphs: {
            ...fixture.normalized.graphs,
            growth_graph: { status: 'pending' },
          },
        },
      });
    const { worker } = components(other, jest.fn(), statsRemote);
    await expect(worker.processNext()).resolves.toBe(true);
    expect(await service().detail(scope(), id)).toMatchObject({
      status: 'PARTIAL',
      partial: 1,
      completed: 1,
      targets: [{ pointsUpserted: 2 }],
    });
    expect(statsRemote).toHaveBeenCalledTimes(2);
    expect(await attributions()).toMatchObject([
      { sourceId: alternate.id, dataType: 'STATS' },
    ]);
    expect(
      await db.telegramChannelStatsSnapshot.count({ where: { workspaceId } }),
    ).toBe(1);
  });

  it('retries transient stats reads without projecting unavailable data, then finishes the same command', async () => {
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'CHANNEL',
      channelId,
      section: 'BROADCAST_STATS',
    });
    const statsRemote = jest
      .fn()
      .mockResolvedValueOnce({
        raw: {},
        normalized: { status: 'unavailable', errorCode: 'NETWORK_TIMEOUT' },
        availableFields: [],
        warnings: [],
      })
      .mockResolvedValueOnce(statsFixture());
    const { worker } = components(other, jest.fn(), statsRemote);
    await expect(worker.processNext()).resolves.toBe(true);
    expect(await service().detail(scope(), id)).toMatchObject({
      active: true,
      completed: 0,
    });
    expect(
      await db.telegramChannelStatsSnapshot.count({ where: { workspaceId } }),
    ).toBe(0);
    await db.telegramManualSyncTarget.updateMany({
      where: { operationId: id },
      data: { statsDueAt: new Date(0) },
    });
    await expect(worker.processNext()).resolves.toBe(true);
    expect(await service().detail(scope(), id)).toMatchObject({
      status: 'SUCCESS',
      successful: 1,
      active: false,
    });
    expect(
      await db.telegramChannelStatsSnapshot.count({ where: { workspaceId } }),
    ).toBe(1);
    expect(statsRemote).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending statistics read without committing snapshot, points or attribution', async () => {
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'CHANNEL',
      channelId,
      section: 'BROADCAST_STATS',
    });
    let entered!: () => void;
    let release!: (value: ReturnType<typeof statsFixture>) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const remote = jest.fn().mockImplementation(() => {
      entered();
      return new Promise<ReturnType<typeof statsFixture>>((resolve) => {
        release = resolve;
      });
    });
    const { worker } = components(other, jest.fn(), remote);
    const work = worker.processNext();
    await started;
    await cancelManualSync(db as never, scope(), id);
    release(statsFixture());
    await expect(work).resolves.toBe(true);
    expect(await service().detail(scope(), id)).toMatchObject({
      status: 'CANCELLED',
      cancelled: 1,
    });
    expect(
      await db.telegramChannelStatsSnapshot.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(
      await db.telegramChannelStatsPoint.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(await attributions()).toHaveLength(0);
    expect(await channel()).toMatchObject({
      lastBroadcastStatsObservedAt: null,
    });
  });

  it.each([600, null])(
    'persists a stats FloodWait (%s) on the exact source and defers its sibling target without another RPC',
    async (wait) => {
      const sibling = await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Sibling stats',
          telegramChatId: String(randomInt(100000000, 999999999)),
        },
      });
      await db.telegramChannelAdminLink.create({
        data: {
          workspaceId,
          telegramChannelId: sibling.id,
          telegramUserAccountIntegrationId: account.id,
        },
      });
      const id = await admitManualSync(db as never, scope(), {
        clientCommandId: randomUUID(),
        scope: 'WORKSPACE',
        section: 'BROADCAST_STATS',
      });
      const statsRemote = jest.fn().mockResolvedValue({
        raw: {},
        normalized: {
          status: 'flood_wait',
          errorCode: wait === null ? 'FLOOD_WAIT' : 'FLOOD_WAIT_600',
          floodWaitSeconds: wait,
        },
        availableFields: [],
        warnings: ['rate limited'],
      });
      const { worker } = components(other, jest.fn(), statsRemote);
      await expect(worker.processNext()).resolves.toBe(true);
      await expect(worker.processNext()).resolves.toBe(true);
      expect(statsRemote).toHaveBeenCalledTimes(1);
      const source = await db.telegramUserAccountIntegration.findUniqueOrThrow({
        where: { id: account.id },
      });
      expect(source.manualSyncRetryAfter!.getTime()).toBeGreaterThan(
        Date.now() + (wait ?? 300) * 1000 - 10_000,
      );
      const targets = await db.telegramManualSyncTarget.findMany({
        where: { operationId: id },
        orderBy: { attempts: 'asc' },
      });
      expect(
        targets.map(({ attempts, status }) => ({ attempts, status })),
      ).toEqual([
        { attempts: 0, status: 'PENDING' },
        { attempts: 1, status: 'PENDING' },
      ]);
      expect(
        await db.telegramChannelStatsSnapshot.count({ where: { workspaceId } }),
      ).toBe(0);
      await expect(worker.processNext()).resolves.toBe(false);
    },
  );

  it('rolls back channel and source writes if the durable checkpoint fails', async () => {
    const historical = components(
      db,
      jest.fn().mockResolvedValue(info(250)),
    ).historical;
    await expect(
      historical.syncPublicChannelInfo(workspaceId, channelId, account, {
        allowedAccountIds: new Set([account.id]),
        beforeRemote: () => Promise.resolve(),
        assertLive: () => Promise.resolve(),
        onCommitted: () => Promise.reject(new Error('Lost claim')),
      }),
    ).rejects.toThrow('Lost claim');
    expect(await channel()).toMatchObject({
      currentSubscribersCount: 100,
      lastPublicSyncedAt: null,
    });
    expect(await attributions()).toHaveLength(0);
    expect(
      await db.telegramChannelSourceAccess.findFirst({
        where: { workspaceId, channelId },
      }),
    ).toMatchObject({ role: 'ADMIN', lastCheckedAt: null });
  });

  it('commits the public observation and partial receipt together on worker recovery', async () => {
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'WORKSPACE',
    });
    const remote = jest.fn().mockResolvedValue(info(321, null));
    const { worker, cache } = components(other, remote);
    const key = `api:${actorUserId}:${workspaceId}:GET:/telegram-channels/cards`;
    await cache.getOrSet(key, 90_000, () => Promise.resolve('old'));
    await expect(worker.processNext()).resolves.toBe(true);
    expect(remote).toHaveBeenCalledTimes(2); // capability read + authoritative full observation
    const result = await service().detail(scope(), id);
    expect(result).toMatchObject({
      status: 'PARTIAL',
      total: 1,
      completed: 1,
      partial: 1,
      active: false,
    });
    expect(result.targets[0]).toMatchObject({
      channelId,
      status: 'PARTIAL',
      subscribersCount: 321,
    });
    expect(await channel()).toMatchObject({
      currentSubscribersCount: 321,
      pendingJoinRequestsCount: 8,
    });
    expect(await attributions()).toHaveLength(1);
    await expect(
      cache.getOrSet(key, 90_000, () => Promise.resolve('new')),
    ).resolves.toBe('new');
    await expect(worker.processNext()).resolves.toBe(false);
  });

  it('cancels an in-flight read without committing stale data', async () => {
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(),
      scope: 'CHANNEL',
      channelId,
    });
    let release!: (value: ResolvedTelegramEntity) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const remote = jest
      .fn()
      .mockResolvedValueOnce(info(100))
      .mockImplementationOnce(() => {
        entered();
        return new Promise<ResolvedTelegramEntity>((resolve) => {
          release = resolve;
        });
      });
    const { worker } = components(other, remote);
    const work = worker.processNext();
    await started;
    await cancelManualSync(db as never, scope(), id);
    release(info(500));
    await expect(work).resolves.toBe(true);
    expect(await service().detail(scope(), id)).toMatchObject({
      status: 'CANCELLED',
      cancelled: 1,
      completed: 1,
    });
    expect(await channel()).toMatchObject({
      currentSubscribersCount: 100,
      lastPublicSyncedAt: null,
    });
    expect(await attributions()).toHaveLength(0);
  });

  it('releases a timed-out read slot while its late response remains fenced', async () => {
    const id = await admitManualSync(db as never, scope(), {
      clientCommandId: randomUUID(), scope: 'CHANNEL', channelId,
    });
    let release!: (value: ResolvedTelegramEntity) => void;
    let enter!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    const remote = jest.fn().mockResolvedValueOnce(info(100)).mockImplementationOnce(() => {
      enter();
      return new Promise<ResolvedTelegramEntity>(resolve => { release = resolve; });
    });
    const { worker, historical } = components(other, remote);
    let finished!: () => void;
    const settled = new Promise<void>(resolve => { finished = resolve; });
    const sync = historical.syncPublicChannelInfo.bind(historical);
    jest.spyOn(historical, 'syncPublicChannelInfo').mockImplementation(async (...args) => {
      try { return await sync(...args); } finally { finished(); }
    });
    const nativeTimer = global.setTimeout;
    let expire!: () => void;
    const timer = jest.spyOn(global, 'setTimeout').mockImplementation(((callback: () => void, delay?: number) => {
      if (delay === 45_000 && !expire) expire = callback;
      return nativeTimer(callback, delay);
    }) as typeof setTimeout);
    try {
      const work = worker.processNext();
      await entered;
      expire();
      await expect(work).resolves.toBe(true);
      expect(await service().detail(scope(), id)).toMatchObject({ status: 'PENDING', completed: 0 });
      release(info(500));
      await settled;
      expect(await channel()).toMatchObject({ currentSubscribersCount: 100, lastPublicSyncedAt: null });
      expect(await attributions()).toHaveLength(0);
    } finally {
      release?.(info(500));
      timer.mockRestore();
    }
  });

  it('serves a durable 202, exact replay and author-scoped compact history', async () => {
    const testModule = await Test.createTestingModule({
      controllers: [TelegramManualSyncOperationsController],
      providers: [
        { provide: TelegramManualSyncOperationsService, useValue: service() },
        {
          provide: WorkspaceService,
          useValue: {
            resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest<{
            headers: Record<string, string>;
            user?: { sub: string };
          }>();
          const actor = req.headers['x-test-actor'];
          if (actor !== actorUserId && actor !== teammateId) return false;
          req.user = { sub: actor };
          return true;
        },
      })
      .compile();
    const app = testModule.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    try {
      await app.init();
      const api = request(app.getHttpServer() as Parameters<typeof request>[0]);
      const path = '/telegram-sync/manual-operations';
      const input = { clientCommandId: randomUUID(), scope: 'WORKSPACE' };
      const accepted = await api
        .post(path)
        .set('x-test-actor', actorUserId)
        .send(input)
        .expect(202);
      expect(accepted.headers['cache-control']).toContain('no-store');
      const body = accepted.body as TelegramManualSyncOperation;
      expect(body).toMatchObject({ total: 1, active: true });
      const replay = await api
        .post(path)
        .set('x-test-actor', actorUserId)
        .send(input)
        .expect(202);
      expect((replay.body as TelegramManualSyncOperation).id).toBe(body.id);
      const history = await api
        .get(path)
        .set('x-test-actor', actorUserId)
        .expect(200);
      const summaries = history.body as TelegramManualSyncOperation[];
      expect(summaries).toHaveLength(1);
      expect(summaries[0]).not.toHaveProperty('targets');
      await api
        .get(`${path}/${body.id}`)
        .set('x-test-actor', teammateId)
        .expect(404);
      await api
        .post(`${path}/${body.id}/cancel`)
        .set('x-test-actor', teammateId)
        .expect(404);
      await api
        .post(path)
        .set('x-test-actor', actorUserId)
        .send({ ...input, clientCommandId: 'invalid' })
        .expect(400);
      const statsInput = {
        clientCommandId: randomUUID(),
        scope: 'WORKSPACE',
        section: 'BROADCAST_STATS',
      };
      const statsAdmission = await api
        .post(path)
        .set('x-test-actor', actorUserId)
        .send(statsInput)
        .expect(202);
      const statsReceipt = statsAdmission.body as TelegramManualSyncOperation;
      expect(statsReceipt).toMatchObject({
        section: 'BROADCAST_STATS',
        active: true,
        total: 1,
      });
      await api
        .post(path)
        .set('x-test-actor', actorUserId)
        .send({ ...statsInput, section: 'PUBLIC_INFO' })
        .expect(409);
      await api
        .get(`${path}/${statsReceipt.id}`)
        .set('x-test-actor', teammateId)
        .expect(404);
    } finally {
      await app.close();
    }
  });
});
