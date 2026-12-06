import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramManagedPostCommandService } from '../../telegram/telegram-channels/telegram-managed-post-command.service';
import { TelegramManagedPostGroupPresentationService } from '../../telegram/telegram-channels/telegram-managed-post-group-presentation.service';
import { TelegramManagedPostMediaStorageService } from '../../telegram/telegram-channels/telegram-managed-post-media-storage.service';
import { TelegramManagedPostRevisionStore } from '../../telegram/telegram-channels/telegram-managed-post-revision.store';
import { type CreateCrossPromotionPlanDto } from './dto';
import {
  assertDirectDraftPlacement,
  attachDirectDraftPlacement,
  finalizeDirectDraftSchedule,
} from './cross-promotion-draft-scheduling.store';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Direct VP draft scheduling in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let channelId: string;

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error('Direct VP draft tests require an isolated localhost DB');
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });

  beforeEach(async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Isolated Direct VP workspace' },
      select: { id: true },
    });
    workspaceId = workspace.id;
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@example.invalid`,
        name: 'Direct VP fixture actor',
        passwordHash: 'unusable-test-fixture',
      },
      select: { id: true },
    });
    userId = user.id;
    await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'admin' },
    });
    const channel = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Direct VP fixture channel',
        autoSyncEnabled: false,
      },
      select: { id: true },
    });
    channelId = channel.id;
  });

  afterEach(async () => {
    await db.telegramManagedPostScheduleAdmission.deleteMany({
      where: { workspaceId },
    });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  async function draft() {
    const anchor = '2031-02-12T10:00:00.123+01:00';
    const followup = '2031-02-12T14:00:00.124+03:00';
    const content = {
      title: 'Direct promotion creative',
      text: 'Isolated publication fixture',
      imageUrls: [],
      buttonRows: [],
    };
    const first = {
      id: randomUUID(),
      post: content,
      placements: [{ telegramChannelId: channelId, scheduledAt: anchor }],
    };
    const next = {
      id: randomUUID(),
      post: content,
      placements: [{ telegramChannelId: channelId, scheduledAt: followup }],
    };
    const expected: CreateCrossPromotionPlanDto = {
      kind: 'DIRECT_MUTUAL',
      title: `Direct VP ${randomUUID()}`,
      publisherChannelIds: [channelId],
      partnerChannelIds: [],
      targets: [],
      publicationPost: { ...content, publisherPublications: [first, next] },
      scheduledAt: anchor,
    };
    const plan = await db.crossPromotionPlan.create({
      data: {
        createdByUserId: userId,
        workspaceId,
        kind: expected.kind,
        title: expected.title,
        publisherChannelIds: expected.publisherChannelIds,
        partnerChannelIds: expected.partnerChannelIds,
        targets: [],
        publicationPost: expected.publicationPost,
        scheduledAt: new Date(anchor),
        nextDueAt: new Date(anchor),
      },
      select: { id: true },
    });
    return {
      scope: { workspaceId, planId: plan.id, expected },
      first,
      next,
    };
  }

  function commands(client: PrismaClient) {
    const workspace = new WorkspaceService(
      client as never,
      new RequestContextService(),
      { headers: { 'x-workspace-id': workspaceId } } as never,
    );
    return new TelegramManagedPostCommandService(
      client as never,
      workspace,
      {} as never,
      {
        findOne: async (_userId: string, id: string) => {
          const channel = await client.telegramChannel.findFirst({
            where: { id, workspaceId, isActive: true },
          });
          if (!channel) throw new NotFoundException('Channel unavailable');
          return channel;
        },
      } as never,
      new TelegramManagedPostGroupPresentationService(client as never),
      {} as never,
      {} as never,
      new TelegramManagedPostMediaStorageService({} as never),
      new TelegramManagedPostRevisionStore(client as never),
    );
  }

  function create(
    client: PrismaClient,
    scope: Parameters<typeof attachDirectDraftPlacement>[1],
    publicationId: string,
    afterAttach?: (tx: Prisma.TransactionClient) => Promise<void>,
  ) {
    return commands(client).createManagedPost(
      userId,
      channelId,
      { title: `Draft ${randomUUID()}`, text: 'Synthetic Direct VP creative' },
      {
        onCreated: async (tx, managedPostId) => {
          await attachDirectDraftPlacement(tx, scope, {
            telegramChannelId: channelId,
            publicationId,
            managedPostId,
          });
          await afterAttach?.(tx);
        },
      },
    );
  }

  it('rolls back a competing draft and revision, then permits replacement only after deletion', async () => {
    const { scope, first } = await draft();
    let markAttached!: () => void;
    let release!: () => void;
    const attached = new Promise<void>((resolve) => {
      markAttached = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const accepted = create(db, scope, first.id, async () => {
      markAttached();
      await held;
    });
    try {
      await Promise.race([attached, accepted]);
      await expect(create(second, scope, first.id)).rejects.toBeInstanceOf(
        ConflictException,
      );
    } finally {
      release();
      await accepted;
    }
    const committed = await accepted;
    await expect(create(second, scope, first.id)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      db.telegramManagedPost.count({ where: { workspaceId } }),
    ).resolves.toBe(1);
    await expect(
      db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).resolves.toBe(1);

    await second.telegramManagedPost.delete({ where: { id: committed.id } });
    const replacement = await create(second, scope, first.id);
    const binding = {
      publicationId: first.id,
      telegramChannelId: channelId,
      managedPostId: replacement.id,
    };
    await expect(
      db.$transaction((tx) =>
        assertDirectDraftPlacement(tx, scope, {
          ...binding,
          managedPostId: committed.id,
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      second.$transaction((tx) =>
        assertDirectDraftPlacement(tx, scope, binding),
      ),
    ).resolves.toBeUndefined();
    await expect(
      db.crossPromotionPlan.findUnique({ where: { id: scope.planId } }),
    ).resolves.toMatchObject({
      placementPostIds: [binding],
    });
    const acceptedModes = [
      { scheduleMode: 'LOCAL', sourceType: 'BOT' },
      {
        scheduleMode: 'TELEGRAM_NATIVE',
        sourceType: 'MTPROTO',
        telegramRemoteStatus: 'SCHEDULED',
        telegramScheduledMessageIds: [String(randomInt(1, 1_000_000))],
      },
    ] satisfies Prisma.TelegramManagedPostUpdateInput[];
    for (const mode of acceptedModes) {
      await second.telegramManagedPost.update({
        where: { id: replacement.id },
        data: {
          ...mode,
          status: 'SCHEDULED',
          scheduledAt: new Date(first.placements[0].scheduledAt),
        },
      });
      await expect(
        db.$transaction((tx) => assertDirectDraftPlacement(tx, scope, binding)),
      ).rejects.toBeInstanceOf(ConflictException);
    }
  });

  it('rejects foreign scopes, unknown slots and stale edits while comparing JSON canonically', async () => {
    const { scope, first, next } = await draft();
    await expect(
      create(second, { ...scope, workspaceId: randomUUID() }, first.id),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(create(second, scope, randomUUID())).rejects.toBeInstanceOf(
      ConflictException,
    );

    const { publisherPublications, ...content } =
      scope.expected.publicationPost;
    await create(
      second,
      {
        ...scope,
        expected: {
          ...scope.expected,
          scheduledAt: new Date(scope.expected.scheduledAt).toISOString(),
          publicationPost: { publisherPublications, ...content },
        },
      },
      first.id,
    );
    const changed = await second.crossPromotionPlan.update({
      where: { id: scope.planId },
      data: {
        publicationPost: {
          ...scope.expected.publicationPost,
          text: 'New immutable publisher manifest',
        },
      },
    });
    await expect(create(db, scope, next.id)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      finalizeDirectDraftSchedule(db, scope, 'stale browser error'),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      db.crossPromotionPlan.findUnique({ where: { id: scope.planId } }),
    ).resolves.toEqual(changed);
    await expect(
      db.telegramManagedPostRevision.count({ where: { workspaceId } }),
    ).resolves.toBe(1);
  });

  it('finalizes the latest unique placements at the booked instants and preserves an active plan', async () => {
    const { scope, first, next } = await draft();
    const early = await create(db, scope, first.id);
    const firstAt = new Date(first.placements[0].scheduledAt);
    const nextAt = new Date(next.placements[0].scheduledAt);
    await db.telegramManagedPost.update({
      where: { id: early.id },
      data: {
        status: 'SCHEDULED',
        scheduledAt: firstAt,
        scheduleMode: 'LOCAL',
        sourceType: 'BOT',
      },
    });
    await expect(
      finalizeDirectDraftSchedule(db, scope, 'One publication is pending'),
    ).resolves.toMatchObject({ status: 'DRAFT' });
    await expect(
      finalizeDirectDraftSchedule(second, scope, null),
    ).resolves.toMatchObject({
      status: 'DRAFT',
      lastError: 'One publication is pending',
    });

    const later = await create(second, scope, next.id);
    await db.telegramManagedPost.update({
      where: { id: later.id },
      data: {
        status: 'SCHEDULED',
        scheduledAt: new Date(nextAt.getTime() + 1),
        scheduleMode: 'TELEGRAM_NATIVE',
        sourceType: 'MTPROTO',
        telegramRemoteStatus: 'SCHEDULED',
        telegramScheduledMessageIds: [String(randomInt(1, 1_000_000))],
      },
    });
    await expect(
      finalizeDirectDraftSchedule(db, scope, 'The saved slot differs'),
    ).resolves.toMatchObject({ status: 'DRAFT' });
    await second.telegramManagedPost.update({
      where: { id: later.id },
      data: { scheduledAt: nextAt, telegramRemoteStatus: 'UNKNOWN' },
    });
    await expect(
      finalizeDirectDraftSchedule(db, scope, 'Unconfirmed native scheduling'),
    ).resolves.toMatchObject({ status: 'DRAFT' });
    await second.telegramManagedPost.update({
      where: { id: later.id },
      data: {
        telegramRemoteStatus: 'SCHEDULED',
        deliveryClaimOwner: `native-cancel:${randomUUID()}`,
        deliveryClaimExpiresAt: new Date(0),
      },
    });
    await expect(
      finalizeDirectDraftSchedule(
        db,
        scope,
        'Native cancellation is uncertain',
      ),
    ).resolves.toMatchObject({ status: 'DRAFT' });
    await second.$transaction(async (tx) => {
      await tx.telegramManagedPost.update({
        where: { id: later.id },
        data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
      });
      await tx.telegramManagedPostScheduleAdmission.create({
        data: {
          workspaceId,
          channelId,
          postId: later.id,
          scheduledAt: nextAt,
          payloadHash: randomBytes(32).toString('hex'),
        },
      });
    });
    await expect(
      finalizeDirectDraftSchedule(
        db,
        scope,
        'Native admission is still pending',
      ),
    ).resolves.toMatchObject({ status: 'DRAFT' });
    await second.telegramManagedPostScheduleAdmission.delete({
      where: { postId: later.id },
    });
    const completed = await finalizeDirectDraftSchedule(
      db,
      scope,
      'An earlier request remembered a partial result',
    );
    expect(completed).toMatchObject({
      status: 'SCHEDULED',
      lastError: null,
      scheduledAt: firstAt,
      nextDueAt: firstAt,
      placementPostIds: [
        { publicationId: first.id, managedPostId: early.id },
        { publicationId: next.id, managedPostId: later.id },
      ],
    });
    const active = await second.crossPromotionPlan.update({
      where: { id: scope.planId },
      data: { status: 'ACTIVE' },
    });
    await expect(
      finalizeDirectDraftSchedule(db, scope, 'An outdated failure'),
    ).resolves.toEqual(active);
  });
});
