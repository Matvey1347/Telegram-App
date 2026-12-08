import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  ChannelReadObservation,
  StaleChannelReadObservation,
} from './telegram-channel-read-observation';
import type { PrismaService } from '../../../prisma/prisma.service';
import { managedPostReadSnapshotWhere } from './telegram-managed-post-identity-write';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Explicit managed-post read snapshot fencing', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let postId: string;

  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      throw new Error(
        'Only an explicit local publication test database is supported.',
      );
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await db.$connect();
  });

  beforeEach(async () => {
    const marker = randomUUID();
    const user = await db.user.create({
      data: {
        email: `${marker}@example.invalid`,
        name: marker,
        passwordHash: 'test-fixture',
      },
    });
    userId = user.id;
    const workspace = await db.workspace.create({ data: { name: marker } });
    workspaceId = workspace.id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'owner' },
    });
    const channel = await db.telegramChannel.create({
      data: {
        title: marker,
        telegramChatId: '123',
        workspaceId,
        assignedMemberId: member.id,
        autoSyncEnabled: false,
      },
    });
    const post = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channel.id,
        assignedMemberId: member.id,
        title: marker,
        status: 'SCHEDULED',
        telegramScheduledMessageIds: ['17'],
      },
    });
    postId = post.id;
  });

  afterEach(async () => {
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.telegramChannel.deleteMany({ where: { workspaceId } });
    await db.workspace.delete({ where: { id: workspaceId } });
    await db.user.delete({ where: { id: userId } });
  });

  afterAll(async () => db.$disconnect());

  it('supersedes an older remote read even when the newer result does not modify posts', async () => {
    const channel = await db.telegramChannel.findFirstOrThrow({
      where: { workspaceId },
    });
    const account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        telegramUserId: '42',
        label: 'Fixture',
        apiId: 'fixture',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
        status: 'connected',
      },
    });
    const older = await ChannelReadObservation.begin(
      db as unknown as PrismaService,
      channel,
      account,
      undefined,
      'managed-posts',
    );
    const newer = await ChannelReadObservation.begin(
      db as unknown as PrismaService,
      channel,
      account,
      undefined,
      'managed-posts',
    );
    expect(+newer.observedAt).toBeGreaterThan(+older.observedAt);
    await newer.run(async () => undefined);
    const projection = jest.fn(async () => undefined);
    await expect(older.run(projection)).rejects.toBeInstanceOf(
      StaleChannelReadObservation,
    );
    expect(projection).not.toHaveBeenCalled();
    const controller = new AbortController();
    const execution = {
      expectedChatId: '123',
      signal: controller.signal,
      beforeRemote: async () => undefined,
      assertLive: async () => controller.signal.throwIfAborted(),
    };
    const cancelled = await ChannelReadObservation.begin(
      db as unknown as PrismaService,
      channel,
      account,
      execution,
      'managed-posts',
    );
    await expect(
      cancelled.run(async (tx) => {
        await tx.telegramManagedPost.update({
          where: { id: postId },
          data: { telegramRemoteStatus: 'MISSING' },
        });
        controller.abort();
        await cancelled.assertLive(tx);
      }),
    ).rejects.toThrow();
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({ telegramRemoteStatus: 'NONE' });
  });

  it('rejects an older read after the schedule changes with identical message IDs', async () => {
    const snapshot = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    const bookedAt = new Date(Date.now() + 3_600_000);
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        scheduledAt: bookedAt,
        updatedAt: snapshot.updatedAt,
      },
    });
    const stale = await db.telegramManagedPost.updateMany({
      where: managedPostReadSnapshotWhere(snapshot),
      data: { telegramRemoteStatus: 'MISSING' },
    });
    expect(stale.count).toBe(0);
    const current = await db.telegramManagedPost.findUniqueOrThrow({
      where: { id: postId },
    });
    expect(current.scheduledAt).toEqual(bookedAt);
    expect(current.telegramScheduledMessageIds).toEqual(['17']);
    expect(current.telegramRemoteStatus).toBe('NONE');
    const fresh = await db.telegramManagedPost.updateMany({
      where: managedPostReadSnapshotWhere(current),
      data: { telegramRemoteStatus: 'MISSING' },
    });
    expect(fresh.count).toBe(1);
  });

  it('leaves active delivery and native lineage untouched even with a fresh snapshot', async () => {
    const live = await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        deliveryClaimOwner: randomUUID(),
        deliveryClaimExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect(
      (
        await db.telegramManagedPost.updateMany({
          where: managedPostReadSnapshotWhere(live),
          data: { telegramRemoteStatus: 'MISSING' },
        })
      ).count,
    ).toBe(0);
    const native = await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        deliveryClaimOwner: null,
        deliveryClaimExpiresAt: null,
        nativeScheduleLineageRequired: true,
      },
    });
    expect(
      (
        await db.telegramManagedPost.updateMany({
          where: managedPostReadSnapshotWhere(native),
          data: { status: 'PUBLISHED' },
        })
      ).count,
    ).toBe(0);
    expect(
      await db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } }),
    ).toMatchObject({
      status: 'SCHEDULED',
      telegramRemoteStatus: 'NONE',
      nativeScheduleLineageRequired: true,
    });
  });
});
