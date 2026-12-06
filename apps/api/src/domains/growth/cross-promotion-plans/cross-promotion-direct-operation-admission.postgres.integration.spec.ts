import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import type { CreateCrossPromotionPlanDto } from './dto';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Direct VP operation admission in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let actorId: string;
  let teammateId: string;
  let channelId: string;
  let inviteLinkId: string;
  let foreignWorkspaceId: string;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error(
        'Direct VP admission tests require an isolated localhost DB',
      );
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });

  beforeEach(async () => {
    const workspaces = await Promise.all([
      db.workspace.create({ data: { name: 'Direct VP admission fixture' } }),
      db.workspace.create({ data: { name: 'Other Direct VP workspace' } }),
    ]);
    workspaceId = workspaces[0].id;
    foreignWorkspaceId = workspaces[1].id;
    const actors = await Promise.all(
      ['Publisher', 'Teammate'].map((name) =>
        db.user.create({
          data: {
            email: `${randomUUID()}@example.invalid`,
            name,
            passwordHash: 'unusable-test-fixture',
          },
        }),
      ),
    );
    actorId = actors[0].id;
    teammateId = actors[1].id;
    await db.workspaceMember.createMany({
      data: [actorId, teammateId].map((userId) => ({
        workspaceId,
        userId,
        role: 'admin',
      })),
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Fixture publisher', autoSyncEnabled: false },
    });
    channelId = channel.id;
    const account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Fixture account',
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
      },
    });
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        telegramUserAccountIntegrationId: account.id,
      },
    });
    const link = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        name: 'Fixture link',
        url: `https://example.invalid/${randomUUID()}`,
        joinedCount: 7,
      },
    });
    inviteLinkId = link.id;
  });

  afterEach(async () => {
    await db.workspace.deleteMany({
      where: { id: { in: [workspaceId, foreignWorkspaceId] } },
    });
    await db.user.deleteMany({ where: { id: { in: [actorId, teammateId] } } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  function service(client: PrismaClient, selectedWorkspace = workspaceId) {
    const workspace = new WorkspaceService(
      client as never,
      new RequestContextService(),
      {
        headers: { 'x-workspace-id': selectedWorkspace },
      } as never,
    );
    return new CrossPromotionPlansService(
      client as never,
      workspace,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  function dto(): CreateCrossPromotionPlanDto {
    const scheduledAt = '2031-02-12T10:00:00.123+01:00';
    const post = {
      title: 'Direct placement',
      text: 'Fixture creative',
      imageUrls: [],
      buttonRows: [],
    };
    return {
      kind: 'DIRECT_MUTUAL',
      title: `Fixture VP ${randomUUID()}`,
      publisherChannelIds: [channelId],
      partnerChannelIds: [],
      targets: [{ telegramChannelId: channelId, inviteLinkId }],
      publicationPost: {
        ...post,
        publisherPublications: [
          scheduledAt,
          '2031-02-12T14:00:00.456+03:00',
        ].map((time) => ({
          id: randomUUID(),
          post,
          placements: [{ telegramChannelId: channelId, scheduledAt: time }],
        })),
      },
      scheduledAt,
    };
  }

  it('restores a lost response from another client and preserves distinct exact times', async () => {
    const input = dto();
    const key = randomUUID();
    const admission = await Promise.all([
      service(db).admitDirectScheduling(actorId, key, input),
      service(second).admitDirectScheduling(actorId, key.toUpperCase(), input),
    ]);
    expect(admission[0]).toEqual(admission[1]);
    const operation = await db.crossPromotionDirectOperation.findUniqueOrThrow({
      where: { id: admission[0].id },
      include: { stages: { orderBy: { ordinal: 'asc' } } },
    });
    expect(operation).toMatchObject({
      workspaceId,
      actorUserId: actorId,
      clientCommandId: key,
      planId: admission[0].planId,
    });
    expect(operation.stages).toMatchObject([
      {
        ordinal: 0,
        publicationId: input.publicationPost.publisherPublications![0].id,
        telegramChannelId: channelId,
        bookedAt: new Date('2031-02-12T09:00:00.123Z'),
        phase: 'DRAFT',
        managedPostId: null,
      },
      {
        ordinal: 1,
        publicationId: input.publicationPost.publisherPublications![1].id,
        telegramChannelId: channelId,
        bookedAt: new Date('2031-02-12T11:00:00.456Z'),
        phase: 'DRAFT',
        managedPostId: null,
      },
    ]);
    expect(operation.stages.every(({ dueAt }) => dueAt instanceof Date)).toBe(
      true,
    );
    const equivalent = structuredClone(input);
    equivalent.scheduledAt = new Date(input.scheduledAt).toISOString();
    for (const publication of equivalent.publicationPost
      .publisherPublications!) {
      for (const placement of publication.placements) {
        placement.scheduledAt = new Date(placement.scheduledAt).toISOString();
      }
    }
    await expect(
      service(second).admitDirectScheduling(actorId, key, equivalent),
    ).resolves.toEqual(admission[0]);
    await expect(
      service(db).admitDirectScheduling(actorId, key, {
        ...input,
        title: 'Different request',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await db.crossPromotionPlan.count({ where: { workspaceId } })).toBe(
      1,
    );
    expect(
      await db.crossPromotionDirectOperation.count({ where: { workspaceId } }),
    ).toBe(1);
  });

  it('scopes receipts by actor and workspace and retains the original ID after deletion', async () => {
    const input = dto();
    const key = randomUUID();
    const accepted = await service(db).admitDirectScheduling(
      actorId,
      key,
      input,
    );
    await expect(
      service(second).admitDirectScheduling(teammateId, key, input),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service(second, foreignWorkspaceId).admitDirectScheduling(
        actorId,
        key,
        input,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await db.workspaceMember.create({
      data: { workspaceId: foreignWorkspaceId, userId: actorId, role: 'admin' },
    });
    await expect(
      service(second, foreignWorkspaceId).admitDirectScheduling(
        actorId,
        key,
        input,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await db.crossPromotionPlan.delete({ where: { id: accepted.planId } });
    await expect(
      service(second).admitDirectScheduling(actorId, key, input),
    ).resolves.toEqual(accepted);
    expect(await db.crossPromotionPlan.count({ where: { workspaceId } })).toBe(
      0,
    );
  });

  it('rolls back plan creation and earlier tracking changes when one new slot is overdue', async () => {
    const input = dto();
    const earlier = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        createdByUserId: actorId,
        kind: input.kind,
        title: 'Earlier plan still tracking',
        status: 'ACTIVE',
        publisherChannelIds: [channelId],
        targets: input.targets.map((target) => ({ ...target })),
        publicationPost: input.publicationPost,
        scheduledAt: new Date('2024-01-01T10:00:00Z'),
      },
    });
    input.publicationPost.publisherPublications![1].placements[0].scheduledAt =
      '2024-01-02T10:00:00Z';
    const key = randomUUID();
    await expect(
      service(db).admitDirectScheduling(actorId, key, input),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      await db.crossPromotionPlan.findUniqueOrThrow({
        where: { id: earlier.id },
      }),
    ).toMatchObject({ status: 'ACTIVE', trackingEndsAt: null });
    expect(await db.crossPromotionPlan.count({ where: { workspaceId } })).toBe(
      1,
    );
    expect(
      await db.crossPromotionDirectOperation.count({ where: { workspaceId } }),
    ).toBe(0);
  });

  it('sets the earlier tracking boundary without closing an unfinished Direct plan', async () => {
    const first = await service(db).admitDirectScheduling(
      actorId,
      randomUUID(),
      dto(),
    );
    const input = dto();
    input.scheduledAt = '2031-02-13T10:00:00.123+01:00';
    for (const publication of input.publicationPost.publisherPublications!) {
      for (const placement of publication.placements) {
        placement.scheduledAt = input.scheduledAt;
      }
    }
    await service(second).admitDirectScheduling(actorId, randomUUID(), input);
    expect(
      await db.crossPromotionPlan.findUniqueOrThrow({
        where: { id: first.planId },
      }),
    ).toMatchObject({
      status: 'DRAFT',
      trackingEndsAt: new Date(input.scheduledAt),
    });
    expect(
      await db.crossPromotionDirectStage.count({
        where: { operationId: first.id, phase: 'DRAFT' },
      }),
    ).toBe(2);
  });

  it('uses the same concrete publication identity for legacy-shaped requests and stored slots', async () => {
    const input = dto();
    input.publicationPost.publisherPlacements =
      input.publicationPost.publisherPublications![0].placements;
    delete input.publicationPost.publisherPublications;
    const key = randomUUID();
    const accepted = await service(db).admitDirectScheduling(
      actorId,
      key,
      input,
    );
    const plan = await db.crossPromotionPlan.findUniqueOrThrow({
      where: { id: accepted.planId },
    });
    const stage = await db.crossPromotionDirectStage.findFirstOrThrow({
      where: { operationId: accepted.id },
    });
    expect(plan.publicationPost).toMatchObject({
      publisherPublications: [
        {
          id: stage.publicationId,
          placements: [
            { telegramChannelId: channelId, scheduledAt: input.scheduledAt },
          ],
        },
      ],
    });
    const withoutOffset = structuredClone(input);
    withoutOffset.publicationPost.publisherPlacements![0].scheduledAt =
      '2031-02-12T10:00:00.123';
    await expect(
      service(second).admitDirectScheduling(
        actorId,
        randomUUID(),
        withoutOffset,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    input.publicationPost.publisherPlacements[0].scheduledAt = new Date(
      input.scheduledAt,
    ).toISOString();
    await expect(
      service(second).admitDirectScheduling(actorId, key, input),
    ).resolves.toEqual(accepted);
  });
});
