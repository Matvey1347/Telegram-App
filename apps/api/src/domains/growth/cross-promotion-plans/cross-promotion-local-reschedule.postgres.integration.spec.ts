import { randomUUID } from 'node:crypto';
import {
  PrismaClient,
  type CrossPromotionPlan,
  type TelegramManagedPost,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { CrossPromotionLocalRescheduleCommand } from '@telegram-system/shared';
import { TelegramLocalRescheduleService } from '../../telegram/telegram-channels/telegram-local-reschedule.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { CrossPromotionLocalRescheduleService } from './cross-promotion-local-reschedule.service';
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
  function command(): CrossPromotionLocalRescheduleCommand {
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
