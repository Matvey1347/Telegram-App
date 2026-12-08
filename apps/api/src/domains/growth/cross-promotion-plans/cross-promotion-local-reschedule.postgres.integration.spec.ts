import { randomUUID } from 'node:crypto';
import {
  PrismaClient,
  type CrossPromotionPlan,
  type TelegramManagedPost,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { CrossPromotionRescheduleCommand } from '@telegram-system/shared';
import { TelegramLocalRescheduleService } from '../../telegram/telegram-channels/telegram-local-reschedule.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { CrossPromotionLocalRescheduleService } from './cross-promotion-local-reschedule.service';
import { CrossPromotionLegacyMutationService } from './cross-promotion-legacy-mutation.service';
import { markLegacyPromotionEffect } from './cross-promotion-legacy-mutation-context';
import { commitPromotionMetadata } from './cross-promotion-plan-metadata-fence';
import {
  persistLifecycleDeletion,
  releaseConfirmedLifecycleDeletions,
  assertLifecycleDeletionCurrent,
} from './cross-promotion-lifecycle-deletion-fence';
import { CrossPromotionPlanLifecycleService } from './cross-promotion-plan-lifecycle.service';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Cross-promotion LOCAL reschedule receipts in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let actorUserId: string;
  let assignedMemberId: string;
  let otherUserId: string;
  let service: CrossPromotionLocalRescheduleService;
  let otherService: CrossPromotionLocalRescheduleService;
  let posts: TelegramManagedPost[];
  let plan: CrossPromotionPlan;
  let original: Date;
  let target: Date;

  beforeAll(() => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(databaseUrl!).hostname,
      )
    )
      throw new Error('Isolated localhost PostgreSQL required');
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  beforeEach(async () => {
    workspaceId = (
      await db.workspace.create({
        data: { name: 'Synthetic VP local reschedule' },
      })
    ).id;
    const addMember = async () => {
      const user = await db.user.create({
        data: {
          email: `${randomUUID()}@example.invalid`,
          name: 'Synthetic stage operator',
          passwordHash: 'unusable',
        },
      });
      await db.workspaceMember.create({
        data: { workspaceId, userId: user.id, role: 'owner' },
      });
      return user.id;
    };
    actorUserId = await addMember();
    otherUserId = await addMember();
    assignedMemberId = (
      await db.workspaceMember.findFirstOrThrow({
        where: { workspaceId, userId: actorUserId },
      })
    ).id;
    const workspace = (client: PrismaClient) =>
      new WorkspaceService(client as never, new RequestContextService(), {
        headers: { 'x-workspace-id': workspaceId },
      } as never);
    service = new CrossPromotionLocalRescheduleService(
      db as never,
      workspace(db),
      new CrossPromotionPlanReadService(db as never),
    );
    otherService = new CrossPromotionLocalRescheduleService(
      second as never,
      workspace(second),
      new CrossPromotionPlanReadService(second as never),
    );
    original = new Date(Date.now() + 2 * 86400_000);
    original.setUTCHours(18, 10, 0, 0);
    target = new Date(original);
    target.setUTCHours(10, 10, 0, 0);
  });
  afterEach(async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({
      where: { id: { in: [actorUserId, otherUserId] } },
    });
  });
  afterAll(async () => {
    await Promise.all([db.$disconnect(), second.$disconnect()]);
  });
  async function fixture(count = 2) {
    const channels = await db.telegramChannel.createManyAndReturn({
      data: Array.from({ length: count }, (_, index) => ({
        workspaceId,
        title: `Fixture ${index}`,
        autoSyncEnabled: false,
      })),
    });
    const channelIds = channels.map((channel) => channel.id);
    posts = await db.telegramManagedPost.createManyAndReturn({
      data: channelIds.map((telegramChannelId, index) => ({
        workspaceId,
        telegramChannelId,
        assignedMemberId,
        title: `Fixture ${index}`,
        text: 'Synthetic promotion body',
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        sourceType: 'BOT',
        sourceId: 'fixture-bot',
        scheduledAt: original,
        telegramRemoteStatus: 'NONE',
        origin: 'SYSTEM',
      })),
    });
    plan = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        kind: 'DIRECT_MUTUAL',
        status: 'SCHEDULED',
        title: 'Synthetic VP plan',
        publisherChannelIds: channelIds,
        partnerChannelIds: [],
        targets: [],
        publicationPost: {
          title: 'Synthetic promotion body',
          text: 'Synthetic promotion body',
          publisherPlacements: channelIds.map((telegramChannelId) => ({
            telegramChannelId,
            scheduledAt: original.toISOString(),
            deleteAt: new Date(+original + 86400_000).toISOString(),
          })),
          publisherPublications: [
            {
              id: 'partner-publication',
              post: {
                title: 'Synthetic promotion body',
                text: 'Synthetic promotion body',
              },
              placements: channelIds.map((telegramChannelId) => ({
                telegramChannelId,
                scheduledAt: original.toISOString(),
                deleteAt: new Date(+original + 86400_000).toISOString(),
              })),
            },
          ],
        },
        scheduledAt: original,
        trackingEndsAt: new Date(+original + 86400_000),
        nextDueAt: original,
        placementPostIds: posts.map((post) => ({
          telegramChannelId: post.telegramChannelId,
          managedPostId: post.id,
          publicationId: 'partner-publication',
        })),
        createdByUserId: actorUserId,
      },
    });
  }
  function command(): CrossPromotionRescheduleCommand {
    return {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      expectedPlanRevision: plan.updatedAt.toISOString(),
      changes: posts.map((post) => ({
        publicationId: 'partner-publication',
        channelId: post.telegramChannelId,
        postId: post.id,
        originalScheduledAt: original.toISOString(),
        scheduledAt: target.toISOString(),
        expectedRevision: post.updatedAt.toISOString(),
      })),
    };
  }
  it('persists original and new schedule, original post IDs, plan projection and exact replay', async () => {
    await fixture();
    const input = command();
    const ordinary = new TelegramLocalRescheduleService(
      db as never,
      { workspace: () => Promise.resolve(workspaceId) } as never,
    );
    const {
      postId,
      channelId,
      originalScheduledAt,
      scheduledAt,
      expectedRevision,
    } = input.changes[0];
    await expect(
      ordinary.admit(actorUserId, channelId, postId, {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        originalScheduledAt,
        scheduledAt,
        expectedRevision,
      }),
    ).rejects.toMatchObject({ status: 409 });
    const [receipt, replay] = await Promise.all([
      service.admit(actorUserId, plan.id, input),
      otherService.admit(actorUserId, plan.id, input),
    ]);
    expect(replay).toEqual(receipt);
    expect(receipt.results).toHaveLength(2);
    expect(await otherService.admit(actorUserId, plan.id, input)).toEqual(
      receipt,
    );
    expect(
      await service.detail(actorUserId, plan.id, input.clientCommandId),
    ).toEqual(receipt);
    expect(await service.detail(actorUserId, plan.id, receipt.id)).toEqual(
      receipt,
    );
    expect(await service.list(otherUserId, plan.id)).toEqual([]);
    await expect(
      service.detail(otherUserId, plan.id, receipt.id),
    ).rejects.toMatchObject({ status: 404 });
    const saved = await db.crossPromotionPlan.findUniqueOrThrow({
      where: { id: plan.id },
    });
    expect(saved.scheduledAt).toEqual(target);
    expect(saved.nextDueAt).toEqual(target);
    expect(saved.trackingEndsAt).toEqual(new Date(+target + 86400_000));
    expect(saved.publicationPost).toMatchObject({
      publisherPlacements: posts.map((post) => ({
        telegramChannelId: post.telegramChannelId,
        scheduledAt: target.toISOString(),
        deleteAt: new Date(+target + 86400_000).toISOString(),
      })),
    });
    expect(saved.placementPostIds).toEqual(plan.placementPostIds);
    const current = await db.telegramManagedPost.findMany({
      where: { workspaceId },
    });
    expect(current.map((post) => post.id).sort()).toEqual(
      posts.map((post) => post.id).sort(),
    );
    expect(
      current.every(
        (post) =>
          post.scheduledAt?.getTime() === target.getTime() &&
          post.sourceId === 'fixture-bot',
      ),
    ).toBe(true);
    expect(
      await db.crossPromotionLocalRescheduleReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(1);
    expect(
      await db.telegramManagedPostScheduleAdmission.count({
        where: { workspaceId },
      }),
    ).toBe(0);
    const card = await service.currentPlan(actorUserId, plan.id);
    for (const result of receipt.results) {
      expect(
        card.placementPostIds.find(
          (link) => link.managedPostId === result.postId,
        ),
      ).toMatchObject({
        schedule: {
          mode: 'LOCAL',
          scheduledAt: target.toISOString(),
          updatedAt: result.resultRevision,
        },
      });
    }
    await expect(
      service.admit(actorUserId, plan.id, {
        ...input,
        changes: input.changes.slice(0, 1),
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('rolls back the entire command when an old post was claimed or changed', async () => {
    await fixture();
    const input = command();
    await db.telegramManagedPost.update({
      where: { id: posts[1].id },
      data: {
        deliveryClaimOwner: 'active-publication',
        deliveryClaimExpiresAt: new Date(Date.now() + 60000),
      },
    });
    await expect(
      service.admit(actorUserId, plan.id, input),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await db.crossPromotionLocalRescheduleReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(0);
    expect(
      await db.telegramManagedPost.count({
        where: { workspaceId, scheduledAt: original },
      }),
    ).toBe(2);
    expect(
      (
        await db.crossPromotionPlan.findUniqueOrThrow({
          where: { id: plan.id },
        })
      ).updatedAt,
    ).toEqual(plan.updatedAt);
  });
  it('rejects concurrent plan mutation without waiting on the publication lane', async () => {
    await fixture();
    const input = command();
    let release!: () => void;
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const transaction = second.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CrossPromotionPlan" WHERE id=${plan.id} FOR UPDATE`;
      locked();
      await hold;
    });
    await ready;
    try {
      await expect(
        service.admit(actorUserId, plan.id, input),
      ).rejects.toMatchObject({ status: 409 });
    } finally {
      release();
      await transaction;
    }
    expect(
      await db.crossPromotionLocalRescheduleReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(0);
    expect(
      await db.telegramManagedPost.count({
        where: { workspaceId, scheduledAt: original },
      }),
    ).toBe(2);
  });
  it('applies a single publication/channel while leaving other scheduled IDs and dates untouched', async () => {
    await fixture();
    const input = command();
    const one = input.changes[0];
    const receipt = await service.admit(actorUserId, plan.id, {
      ...input,
      changes: [one],
    });
    expect(receipt.results).toHaveLength(1);
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: one.postId },
        })
      ).scheduledAt,
    ).toEqual(target);
    expect(
      (
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: posts[1].id },
        })
      ).scheduledAt,
    ).toEqual(original);
  });
  it('fences a lifecycle snapshot that races a committed LOCAL reschedule', async () => {
    await fixture();
    let ready!: () => void;
    let release!: () => void;
    const reading = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deletePublishedManagedPosts = jest.fn();
    const lifecycle = new CrossPromotionPlanLifecycleService(
      {
        crossPromotionPlan: {
          findMany: (args: never) => db.crossPromotionPlan.findMany(args),
          updateMany: (args: never) => db.crossPromotionPlan.updateMany(args),
        },
        telegramManagedPost: {
          findMany: async (args: never) => {
            const rows = await db.telegramManagedPost.findMany(args);
            ready();
            await held;
            return rows;
          },
        },
      } as never,
      { deletePublishedManagedPosts } as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );
    const running = lifecycle.processDueActions(new Date(+original + 60000));
    await reading;
    try {
      await service.admit(actorUserId, plan.id, command());
    } finally {
      release();
      await running;
    }
    expect(deletePublishedManagedPosts).not.toHaveBeenCalled();
    expect(
      await db.crossPromotionPlan.findUniqueOrThrow({ where: { id: plan.id } }),
    ).toMatchObject({
      scheduledAt: target,
      nextDueAt: target,
      status: 'SCHEDULED',
    });
  });
  it('does not cancel a still-scheduled publication when an old deletion deadline arrives', async () => {
    await fixture();
    const deletePublishedManagedPosts = jest.fn();
    const lifecycle = new CrossPromotionPlanLifecycleService(
      db as never,
      { deletePublishedManagedPosts } as never,
      { sendPublicationConfirmation: jest.fn() } as never,
    );
    await lifecycle.processDueActions(new Date(+original + 86400_000 + 1000));
    expect(deletePublishedManagedPosts).not.toHaveBeenCalled();
    expect(
      await db.telegramManagedPost.count({
        where: { workspaceId, status: 'SCHEDULED', scheduledAt: original },
      }),
    ).toBe(2);
  });
  function legacyService() {
    return new CrossPromotionLegacyMutationService(
      db as never,
      new WorkspaceService(db as never, new RequestContextService(), {
        headers: { 'x-workspace-id': workspaceId },
      } as never),
    );
  }
  it('excludes a local reschedule while an in-place Telegram edit has been admitted', async () => {
    await fixture();
    const legacy = legacyService();
    let ready!: () => void;
    let release!: () => void;
    const admitted = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let remoteEdits = 0;
    const editing = legacy.run(
      actorUserId,
      plan.id,
      'UPDATE_PUBLICATION',
      { publicationId: 'partner-publication' },
      async () => {
        ready();
        await hold;
        await markLegacyPromotionEffect();
        remoteEdits++;
        return { ok: true };
      },
    );
    await admitted;
    try {
      expect((await legacy.history(actorUserId, plan.id))[0]).toMatchObject({
        status: 'RUNNING',
        effectStartedAt: null,
      });
      expect(await legacy.history(otherUserId, plan.id)).toEqual([]);
      await expect(
        service.admit(actorUserId, plan.id, command()),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        legacy.run(actorUserId, plan.id, 'RESUME', {}, async () => {
          remoteEdits++;
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(remoteEdits).toBe(0);
    } finally {
      release();
      await editing;
    }
    expect(remoteEdits).toBe(1);
    expect((await legacy.history(actorUserId, plan.id))[0].status).toBe(
      'SUCCESS',
    );
    const receipt = await service.admit(actorUserId, plan.id, command());
    expect(receipt.status).toBe('SUCCESS');
  });
  it('retains uncertain legacy effects and rejects blind replay or a competing reschedule', async () => {
    await fixture();
    const legacy = legacyService();
    let effects = 0;
    const action = async () => {
      await markLegacyPromotionEffect();
      effects++;
      throw new Error('Synthetic lost remote response');
    };
    await expect(
      legacy.run(actorUserId, plan.id, 'REMOVE', {}, action),
    ).rejects.toThrow('Synthetic lost remote response');
    const row = (await legacy.history(actorUserId, plan.id))[0];
    expect(row).toMatchObject({
      status: 'UNKNOWN',
      effectStartedAt: expect.any(Date),
    });
    await expect(
      legacy.run(actorUserId, plan.id, 'REMOVE', {}, action),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.admit(actorUserId, plan.id, command()),
    ).rejects.toMatchObject({ status: 409 });
    expect(effects).toBe(1);
    expect(await legacy.cancel(actorUserId, plan.id, row.id)).toMatchObject({
      status: 'UNKNOWN',
    });
  });
  it('cancels only a legacy mutation before its first effect', async () => {
    await fixture();
    const legacy = legacyService();
    let ready!: () => void;
    let release!: () => void;
    const admitted = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let remoteEdits = 0;
    const editing = legacy.run(
      actorUserId,
      plan.id,
      'UPDATE_PUBLICATION',
      {},
      async () => {
        ready();
        await hold;
        await markLegacyPromotionEffect();
        remoteEdits++;
      },
    );
    await admitted;
    const row = (await legacy.history(actorUserId, plan.id))[0];
    expect(await legacy.cancel(actorUserId, plan.id, row.id)).toMatchObject({
      status: 'CANCELLED',
    });
    release();
    await expect(editing).rejects.toMatchObject({ status: 409 });
    expect(remoteEdits).toBe(0);
    expect((await service.admit(actorUserId, plan.id, command())).status).toBe(
      'SUCCESS',
    );
  });
  it('rechecks the exact current slot and published IDs before lifecycle deletion', async () => {
    await fixture(1);
    const managed = await db.telegramManagedPost.update({
      where: { id: posts[0].id },
      data: {
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        publishedAt: original,
        telegramMessageIds: ['301'],
      },
    });
    const due = new Date(+original + 86400_000);
    const targets = [
      {
        postId: managed.id,
        channelId: managed.telegramChannelId,
        publicationId: 'partner-publication',
        scheduledAt: original.toISOString(),
        deleteAt: due.toISOString(),
        publishedAt: original.toISOString(),
        messageIds: ['301'],
      },
    ];
    const scope = { workspaceId, planId: plan.id };
    await expect(
      assertLifecycleDeletionCurrent(db, scope, targets, [managed.id], due),
    ).resolves.toBeUndefined();
    const changed = plan.publicationPost as unknown as {
      publisherPublications: { placements: { deleteAt: string }[] }[];
    };
    changed.publisherPublications[0].placements[0].deleteAt = new Date(
      +due + 86400_000,
    ).toISOString();
    await db.crossPromotionPlan.update({
      where: { id: plan.id },
      data: { publicationPost: changed },
    });
    await expect(
      assertLifecycleDeletionCurrent(db, scope, targets, [managed.id], due),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('persists lifecycle deletion before dispatch and fences conflicting metadata and legacy effects until exact projection', async () => {
    original = new Date(Date.now() - 2 * 86400_000);
    await fixture(1);
    const managed = await db.telegramManagedPost.update({
      where: { id: posts[0].id },
      data: {
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        scheduledAt: null,
        publishedAt: original,
        telegramMessageIds: ['301'],
      },
    });
    const scope = { workspaceId, planId: plan.id };
    const targets = [
      {
        postId: managed.id,
        channelId: managed.telegramChannelId,
        publicationId: 'partner-publication',
        scheduledAt: original.toISOString(),
        deleteAt: new Date(+original + 86400_000).toISOString(),
        publishedAt: original.toISOString(),
        messageIds: ['301'],
      },
    ];
    // Simulate the worker pausing after the committed guard and before Telegram RPC.
    await persistLifecycleDeletion(db as never, undefined, scope, targets, [
      managed.id,
    ]);
    expect(
      await db.crossPromotionLifecycleDeletion.count({ where: scope }),
    ).toBe(1);
    const metadataScope = {
      ...scope,
      actorUserId,
      expectedRevision: plan.updatedAt,
    };
    await expect(
      commitPromotionMetadata(second as never, metadataScope, {
        title: 'Conflicting edit',
      }),
    ).rejects.toMatchObject({ status: 409 });
    let effects = 0;
    await expect(
      legacyService().run(actorUserId, plan.id, 'REMOVE', {}, async () => {
        effects++;
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(effects).toBe(0);
    await persistLifecycleDeletion(db as never, undefined, scope, targets, [
      managed.id,
    ]);
    expect(
      await db.crossPromotionLifecycleDeletion.count({ where: scope }),
    ).toBe(1);
    await releaseConfirmedLifecycleDeletions(db, scope);
    expect(
      await db.crossPromotionLifecycleDeletion.count({ where: scope }),
    ).toBe(1);
    await db.telegramManagedPost.update({
      where: { id: managed.id },
      data: { telegramRemoteStatus: 'AUTO_DELETED' },
    });
    // A restart can release the fence from the exact committed deletion evidence.
    await expect(
      commitPromotionMetadata(second as never, metadataScope, {
        title: 'Confirmed after deletion',
      }),
    ).resolves.toMatchObject({ title: 'Confirmed after deletion' });
    expect(
      await db.crossPromotionLifecycleDeletion.count({ where: scope }),
    ).toBe(0);
  });
  it('processes 100 existing LOCAL channel placements with one bounded receipt', async () => {
    await fixture(100);
    const receipt = await service.admit(actorUserId, plan.id, command());
    expect(receipt.results).toHaveLength(100);
    expect(
      await db.telegramManagedPost.count({
        where: { workspaceId, scheduledAt: target },
      }),
    ).toBe(100);
    expect(
      await db.crossPromotionLocalRescheduleReceipt.count({
        where: { workspaceId },
      }),
    ).toBe(1);
  }, 15000);
});
