import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { type Prisma, PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { CrossPromotionPendingPlacementsService } from './cross-promotion-pending-placements.service';
import { openPendingByPlan } from './cross-promotion-pending-placement';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';
import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';
import { combineHistoricalPlans } from './cross-promotion-plan-merge';
import { CrossPromotionPlanLifecycleService } from './cross-promotion-plan-lifecycle.service';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPlanDraftService } from './cross-promotion-plan-draft.service';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { CrossPromotionScheduleJob } from './cross-promotion-schedule-job';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { WorkspaceJobRegistry } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { activatePlanJob } from './cross-promotion-plan-lock';

const connection = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connection ? describe : describe.skip;

const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const post = (text: string) => ({
  title: '',
  text,
  imageUrls: [],
  buttonRows: [],
});

integration('publications whose post is added later, on PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let assignedMemberId: string;
  let channels: string[];
  let linkId: string;

  beforeAll(async () => {
    const target = new URL(connection!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Tests require a disposable localhost database');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connection! }),
    });
    await db.$connect();
    workspaceId = (
      await db.workspace.create({ data: { name: `pending-${randomUUID()}` } })
    ).id;
    userId = (
      await db.user.create({
        data: {
          email: `pending-${randomUUID()}@example.invalid`,
          name: 'Pending fixture',
          passwordHash: 'unusable-test-fixture',
        },
      })
    ).id;
    assignedMemberId = (
      await db.workspaceMember.create({
        data: { workspaceId, userId, role: 'admin' },
      })
    ).id;
    const account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'test',
        apiId: '1',
        apiHashEncrypted: 'x',
        apiHashIv: 'x',
        apiHashAuthTag: 'x',
      },
    });
    channels = [];
    for (const title of ['a', 'b', 'mine']) {
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title, assignedMemberId },
      });
      channels.push(channel.id);
      await db.telegramChannelAdminLink.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          telegramUserAccountIntegrationId: account.id,
        },
      });
    }
    linkId = (
      await db.telegramInviteLink.create({
        data: {
          workspaceId,
          telegramChannelId: channels[2],
          name: 'Link',
          url: `https://t.me/+${randomUUID()}`,
        },
      })
    ).id;
  });

  afterEach(async () => {
    await db.crossPromotionPendingPlacement.deleteMany({
      where: { workspaceId },
    });
    await db.crossPromotionPlan.deleteMany({ where: { workspaceId } });
    await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    if (workspaceId) await db.workspace.delete({ where: { id: workspaceId } });
    if (userId) await db.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  function setup() {
    const telegram = {
      createManagedPost: jest.fn(
        (
          _user: string,
          telegramChannelId: string,
          payload: {
            title: string;
            text: string;
            deleteAfterHours?: number | null;
          },
          options: {
            onCreated?: (
              tx: Prisma.TransactionClient,
              id: string,
            ) => Promise<void>;
          },
        ) =>
          db.$transaction(async (tx) => {
            const row = await tx.telegramManagedPost.create({
              data: {
                workspaceId,
                telegramChannelId,
                assignedMemberId,
                title: payload.title,
                text: payload.text,
                deleteAfterHours: payload.deleteAfterHours,
                status: 'DRAFT',
              },
            });
            await options?.onCreated?.(tx, row.id);
            return row;
          }),
      ),
      scheduleManagedPost: jest.fn(
        (
          _user: string,
          _channel: string,
          id: string,
          { scheduledAt }: { scheduledAt: string },
        ): Promise<unknown> =>
          db.telegramManagedPost
            .update({
              where: { id },
              data: { status: 'SCHEDULED', scheduledAt: new Date(scheduledAt) },
            })
            .then((row) => row),
      ),
      deleteManagedPost: jest.fn(
        async (
          _user: string,
          _channel: string,
          id: string,
          options?: { onlyUnpublished?: boolean },
        ) => {
          const { count } = await db.telegramManagedPost.deleteMany({
            where: {
              id,
              ...(options?.onlyUnpublished && {
                status: { not: 'PUBLISHED' as const },
              }),
            },
          });
          if (!count) throw new Error('not removed');
        },
      ),
    };
    const read = {
      shape: jest.fn((_: string, row: { id: string }) => Promise.resolve(row)),
    };
    const plans = new CrossPromotionPlansService(
      db as never,
      {
        resolveWorkspaceIdForUser: (user: string) =>
          Promise.resolve(user === 'stranger' ? 'elsewhere' : workspaceId),
      } as never,
      read as never,
      {} as never,
      {} as never,
    );
    const service = new CrossPromotionPendingPlacementsService(
      db as never,
      plans,
      read as never,
      telegram as never,
      {
        ensureMutualPromotionGroup: () => Promise.resolve({ id: 'group' }),
      } as never,
    );
    return { service, plans, telegram, read };
  }

  const slots = (ids: string[], hours = 30) =>
    ids.map((telegramChannelId) => ({
      telegramChannelId,
      scheduledAt: at(hours),
      deleteAt: at(hours + 24),
    }));

  const seed = async ({
    start = 20,
    status = 'SCHEDULED',
    side = 'MINE',
    owed = [channels[0], channels[1]],
    targetChannelId,
  }: {
    start?: number;
    status?: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED';
    side?: 'MINE' | 'PARTNER';
    owed?: string[];
    targetChannelId?: string;
  } = {}) => {
    const plan = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        kind: 'DIRECT_MUTUAL',
        status,
        title: 'VP',
        advertiserId: null,
        publisherChannelIds: [channels[0]],
        targets: [],
        publicationPost: {
          ...post('First'),
          publisherPublications: [
            {
              id: 'first',
              post: post('First'),
              placements: slots([channels[0]], start),
            },
          ],
        },
        placementPostIds: [
          {
            telegramChannelId: channels[0],
            managedPostId: 'sent',
            publicationId: 'first',
          },
        ],
        scheduledAt: new Date(at(start)),
        createdByUserId: 'user',
        pendingPlacements: {
          create: {
            workspaceId,
            clientId: 'form-1',
            side,
            targetChannelId,
            placements: side === 'MINE' ? slots(owed) : [],
          },
        },
      },
      include: { pendingPlacements: true },
    });
    return { planId: plan.id, pendingId: plan.pendingPlacements[0].id };
  };
  const plan = (id: string) =>
    db.crossPromotionPlan.findUniqueOrThrow({
      where: { id },
      include: { pendingPlacements: true },
    });
  const publications = (row: { publicationPost: unknown }) =>
    (
      row.publicationPost as {
        publisherPublications: Array<{ id: string; placements: unknown[] }>;
      }
    ).publisherPublications;
  const added = () => ({
    post: post('Second'),
    placements: slots([channels[0], channels[1]]),
  });
  const allowed = () => Promise.resolve();
  const posts = () =>
    db.telegramManagedPost.findMany({ where: { workspaceId } });

  const deferredDraft = async () => {
    const result = await seed({ owed: [channels[0]] });
    const target = {
      telegramChannelId: channels[2],
      promoId: null,
      inviteLinkId: linkId,
    };
    await db.crossPromotionPlan.update({
      where: { id: result.planId },
      data: {
        status: 'DRAFT',
        deferredOwnOnly: true,
        targets: [target],
        placementPostIds: [],
        publicationPost: {
          ...post(''),
          publisherPublications: [],
          publisherPlacements: [],
          partnerPostSource: 'CUSTOM',
          partnerPublications: [
            { id: 'partner', target, post: post('Ready'), placements: [] },
          ],
        },
      },
    });
    return result;
  };

  it('starts a deferred promotion with a custom partner post and its tracking link', async () => {
    const { plans } = setup();
    const target = {
      telegramChannelId: channels[2],
      inviteLinkId: linkId,
      promoId: null,
      customPost: post('Custom promo'),
    };
    const created = await plans.create('user', {
      kind: 'DIRECT_MUTUAL',
      title: 'Deferred VP',
      publisherChannelIds: [channels[0]],
      targets: [target],
      scheduledAt: at(30),
      publicationPost: {
        ...post(''),
        publisherPublications: [],
        publisherPlacements: [],
        partnerPostSource: 'PROMO',
        partnerPublications: [
          { id: 'partner', target, post: target.customPost, placements: [] },
        ],
      },
      pendingPlacements: [
        { clientId: 'later', side: 'MINE', placements: slots([channels[0]]) },
      ],
    });
    const store = new CrossPromotionPlanPlacementStore(
      db as never,
      {} as never,
      {} as never,
    );
    expect(await store.activateDebtOnly(workspaceId, created.id)).toBe(true);
    expect((await plan(created.id)).status).toBe('SCHEDULED');
    expect(await posts()).toHaveLength(0);
  });

  it('refuses a partner post not chosen on the matching target', async () => {
    const { plans } = setup();
    const target = {
      telegramChannelId: channels[2],
      inviteLinkId: linkId,
      promoId: null,
    };
    await expect(
      plans.create('user', {
        kind: 'DIRECT_MUTUAL',
        title: 'Unchosen',
        publisherChannelIds: [channels[0]],
        targets: [target],
        scheduledAt: at(30),
        publicationPost: {
          ...post(''),
          publisherPublications: [],
          publisherPlacements: [],
          partnerPostSource: 'PROMO',
          partnerPublications: [
            {
              id: 'partner',
              target: { ...target, customPost: post('Not selected') },
              post: post('Not selected'),
              placements: [],
            },
          ],
        },
        pendingPlacements: [
          { clientId: 'later', side: 'MINE', placements: slots([channels[0]]) },
        ],
      }),
    ).rejects.toThrow('Add at least one publishing slot');
  });

  it.each(['first', 'second', 'both'])(
    'refuses an unfilled second promo sharing the same link (%s)',
    async (which) => {
      const { plans } = setup();
      const first = {
        clientId: 'one',
        telegramChannelId: channels[2],
        inviteLinkId: linkId,
        promoId: null,
        customPost: post('Ready'),
      };
      const second = {
        clientId: 'two',
        telegramChannelId: channels[2],
        inviteLinkId: linkId,
        promoId: null,
      };
      const targets =
        which === 'both'
          ? [first, second]
          : [which === 'first' ? first : second];
      await expect(
        plans.create('user', {
          kind: 'DIRECT_MUTUAL',
          title: 'Unfilled',
          publisherChannelIds: [channels[0]],
          targets: [first, second],
          scheduledAt: at(30),
          publicationPost: {
            ...post(''),
            publisherPublications: [],
            publisherPlacements: [],
            partnerPostSource: 'PROMO',
            partnerPublications: targets.map((target, i) => ({
              id: `partner-${i}`,
              target,
              post: post('Ready'),
              placements: [],
            })),
          },
          pendingPlacements: [
            {
              clientId: 'later',
              side: 'MINE',
              placements: slots([channels[0]]),
            },
          ],
        }),
      ).rejects.toThrow('Add at least one publishing slot');
    },
  );

  it.each([42, '  '])(
    'refuses an invalid custom partner post without an internal error (%s)',
    async (text) => {
      const { plans } = setup();
      const target = {
        telegramChannelId: channels[2],
        inviteLinkId: linkId,
        promoId: null,
        customPost: { text },
      };
      await expect(
        plans.create('user', {
          kind: 'DIRECT_MUTUAL',
          title: 'Malformed',
          publisherChannelIds: [channels[0]],
          targets: [target],
          scheduledAt: at(30),
          publicationPost: {
            ...post(''),
            publisherPublications: [],
            publisherPlacements: [],
            partnerPostSource: 'PROMO',
            partnerPublications: [
              { id: 'partner', target, post: post('Ready'), placements: [] },
            ],
          },
          pendingPlacements: [
            {
              clientId: 'later',
              side: 'MINE',
              placements: slots([channels[0]]),
            },
          ],
        } as never),
      ).rejects.toThrow('Add at least one publishing slot');
    },
  );

  it('closes a second partner promo and then the own debt of a custom-post promotion', async () => {
    const { plans, service } = setup();
    const first = {
      clientId: 'one',
      telegramChannelId: channels[2],
      inviteLinkId: linkId,
      promoId: null,
      customPost: post('First'),
    };
    const created = await plans.create('user', {
      kind: 'DIRECT_MUTUAL',
      title: 'Two promos',
      publisherChannelIds: [channels[0]],
      targets: [first],
      scheduledAt: at(30),
      publicationPost: {
        ...post(''),
        publisherPublications: [],
        publisherPlacements: [],
        partnerPostSource: 'PROMO',
        partnerPublications: [
          { id: 'one', target: first, post: first.customPost, placements: [] },
        ],
      },
      pendingPlacements: [
        { clientId: 'own', side: 'MINE', placements: slots([channels[0]]) },
        {
          clientId: 'partner',
          side: 'PARTNER',
          targetChannelId: channels[2],
          placements: [],
        },
      ],
    });
    const store = new CrossPromotionPlanPlacementStore(
      db as never,
      {} as never,
      {} as never,
    );
    expect(await store.activateDebtOnly(workspaceId, created.id)).toBe(true);
    const pending = (await plan(created.id)).pendingPlacements;
    const partner = pending.find((item) => item.side === 'PARTNER')!;
    const own = pending.find((item) => item.side === 'MINE')!;
    const second = { ...first, clientId: 'two', customPost: post('Second') };
    await service.addPublication(
      'user',
      created.id,
      partner.id,
      { target: second, post: second.customPost, placements: [] },
      allowed,
    );
    await service.addPublication(
      'user',
      created.id,
      own.id,
      { post: post('Own'), placements: slots([channels[0]]) },
      allowed,
    );
    expect(
      (await plan(created.id)).pendingPlacements.every(
        (item) => item.resolvedAt,
      ),
    ).toBe(true);
    expect(await posts()).toHaveLength(1);
  });

  it('starts a saved form draft with explicit debt atomically and keeps its link baseline', async () => {
    await db.telegramInviteLink.update({
      where: { id: linkId },
      data: { joinedCount: 23, requestedCount: 4 },
    });
    const target = {
      telegramChannelId: channels[2],
      inviteLinkId: linkId,
      promoId: null,
      customPost: post('Ready'),
    };
    const draft = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        createdByUserId: userId,
        kind: 'DIRECT_MUTUAL',
        title: 'Saved form',
        status: 'DRAFT',
        publisherChannelIds: [channels[0]],
        targets: [],
        scheduledAt: new Date(at(30)),
        publicationPost: { ...post(''), formDraft: { title: 'Saved form' } },
      },
    });
    const dto = {
      kind: 'DIRECT_MUTUAL' as const,
      title: 'Ready to start',
      publisherChannelIds: [channels[0]],
      targets: [target],
      scheduledAt: at(30),
      publicationPost: {
        ...post(''),
        publisherPublications: [],
        publisherPlacements: [],
        partnerPostSource: 'PROMO' as const,
        partnerPublications: [
          { id: 'partner', target, post: target.customPost, placements: [] },
        ],
      },
      pendingPlacements: [
        {
          clientId: 'own',
          side: 'MINE' as const,
          placements: slots([channels[0]]),
        },
      ],
    };
    const registry = new WorkspaceJobRegistry();
    registry.register({
      kind: 'cross_promotion.schedule',
      authorize: () => Promise.resolve(true),
      exclusive: (item, write) => activatePlanJob(db as never, item, write),
      run: () => Promise.resolve({ status: 'SUCCEEDED' }),
    });
    registry.register({
      kind: 'cross_promotion.reschedule',
      authorize: () => Promise.resolve(true),
      exclusive: (item, write) => activatePlanJob(db as never, item, write),
      run: () => Promise.resolve({ status: 'SUCCEEDED' }),
    });
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    };
    const jobs = new WorkspaceJobsService(
      db as never,
      workspace as never,
      registry,
      { wake: () => undefined, notifyCancel: () => undefined } as never,
      new ResponseCacheService(),
    );
    const admission = new CrossPromotionScheduleAdmissionService(
      db as never,
      workspace as never,
      setup().plans,
      jobs,
    );
    await expect(
      admission.reschedule(
        userId,
        draft.id,
        { ...dto, scheduledAt: at(-1) },
        'past-debt-key',
      ),
    ).rejects.toThrow();
    expect((await plan(draft.id)).deferredOwnOnly).toBe(false);
    const alreadyStarted = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        createdByUserId: userId,
        kind: 'DIRECT_MUTUAL',
        title: 'Started',
        status: 'SCHEDULED',
        publisherChannelIds: [channels[0]],
        targets: [],
        scheduledAt: new Date(at(30)),
        publicationPost: { ...post('Existing') },
        placementPostIds: [
          { telegramChannelId: channels[0], managedPostId: 'old-post' },
        ],
      },
    });
    await expect(
      admission.reschedule(userId, alreadyStarted.id, dto, 'started-debt-key'),
    ).rejects.toThrow();
    expect((await plan(alreadyStarted.id)).placementPostIds).toEqual([
      { telegramChannelId: channels[0], managedPostId: 'old-post' },
    ]);
    let releaseEdit!: () => void, editRead!: () => void;
    const editWaiting = new Promise<void>((resolve) => {
      releaseEdit = resolve;
    });
    const editHasRead = new Promise<void>((resolve) => {
      editRead = resolve;
    });
    const draftWriter = new CrossPromotionPlanDraftService(
      {
        crossPromotionPlan: {
          findFirst: (args: Prisma.CrossPromotionPlanFindFirstArgs) =>
            db.crossPromotionPlan.findFirst(args),
          update: async (args: Prisma.CrossPromotionPlanUpdateArgs) => {
            editRead();
            await editWaiting;
            return db.crossPromotionPlan.update(args);
          },
        },
      } as never,
      workspace as never,
      setup().read as never,
    );
    const staleEdit = draftWriter.save(
      userId,
      { kind: 'DIRECT_MUTUAL', draft: { title: 'Stale edit' } } as never,
      draft.id,
    );
    await editHasRead;
    const [started, repeated] = await Promise.all([
      admission.reschedule(userId, draft.id, dto, 'draft-debt-key'),
      admission.reschedule(userId, draft.id, dto, 'draft-debt-key'),
    ]);
    releaseEdit();
    await expect(staleEdit).rejects.toThrow();
    expect(repeated.job.id).toBe(started.job.id);
    await expect(
      admission.reschedule(userId, draft.id, dto, 'another-key'),
    ).rejects.toThrow();
    const job = await db.workspaceJob.findUniqueOrThrow({
      where: { id: started.job.id },
    });
    const owner = (job.payload as { resumeClaimToken: string })
      .resumeClaimToken;
    const saved = await plan(draft.id);
    expect(saved.deferredOwnOnly).toBe(true);
    expect(saved.claimToken).toBe(owner);
    expect(saved.baselineTargetCounters).toMatchObject([
      { inviteLinkId: linkId, joinedCount: 23, requestedCount: 4 },
    ]);
    expect(saved.pendingPlacements).toHaveLength(1);
    await jobs.cancel(userId, job.id);
    const correctedLink = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channels[2],
        name: 'Corrected',
        url: `https://t.me/+${randomUUID()}`,
        joinedCount: 50,
        requestedCount: 7,
      },
    });
    const correctedTarget = { ...target, inviteLinkId: correctedLink.id };
    const corrected = {
      ...dto,
      targets: [correctedTarget],
      publicationPost: {
        ...dto.publicationPost,
        partnerPublications: [
          {
            id: 'partner',
            target: correctedTarget,
            post: correctedTarget.customPost,
            placements: [],
          },
        ],
      },
      pendingPlacements: [
        {
          clientId: 'corrected-own',
          side: 'MINE' as const,
          placements: slots([channels[0]]),
        },
      ],
    };
    await db.crossPromotionPendingPlacement.update({
      where: { id: saved.pendingPlacements[0].id },
      data: {
        placementPostIds: [
          { managedPostId: 'unconfirmed', telegramChannelId: channels[0] },
        ],
      },
    });
    await expect(
      admission.reschedule(userId, draft.id, corrected, 'unconfirmed-debt-key'),
    ).rejects.toThrow();
    expect(
      (await plan(draft.id)).pendingPlacements[0].placementPostIds,
    ).toEqual([
      { managedPostId: 'unconfirmed', telegramChannelId: channels[0] },
    ]);
    await db.crossPromotionPendingPlacement.update({
      where: { id: saved.pendingPlacements[0].id },
      data: { placementPostIds: [] },
    });
    const retried = await admission.reschedule(
      userId,
      draft.id,
      corrected,
      'corrected-debt-key',
    );
    const retryJob = await db.workspaceJob.findUniqueOrThrow({
      where: { id: retried.job.id },
    });
    const retryOwner = (retryJob.payload as { resumeClaimToken: string })
      .resumeClaimToken;
    const recovered = await plan(draft.id);
    expect(recovered.pendingPlacements.map((item) => item.clientId)).toEqual([
      'corrected-own',
    ]);
    expect(recovered.baselineTargetCounters).toMatchObject([
      { inviteLinkId: correctedLink.id, joinedCount: 50, requestedCount: 7 },
    ]);
    const store = new CrossPromotionPlanPlacementStore(
      db as never,
      {} as never,
      {} as never,
    );
    const runner = new CrossPromotionScheduleJob(
      db as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const context = {
      job: {
        workspaceId,
        subjectId: draft.id,
        progressTotal: 0,
        payload: { resumeClaimToken: owner },
      },
      checkpoint: jest.fn(),
      progress: jest.fn(),
    };
    expect(
      await runner.runFor(context as never, 'SCHEDULE', { store }),
    ).toMatchObject({ status: 'FAILED' });
    expect((await plan(draft.id)).status).toBe('DRAFT');
    expect((await plan(draft.id)).lastError).toBeNull();
    context.job.payload.resumeClaimToken = retryOwner;
    await db.telegramInviteLink.update({
      where: { id: correctedLink.id },
      data: { isRevoked: true },
    });
    expect(
      await runner.runFor(context as never, 'SCHEDULE', { store }),
    ).toMatchObject({ status: 'FAILED' });
    expect((await plan(draft.id)).lastError).toBeTruthy();
    await db.telegramInviteLink.update({
      where: { id: correctedLink.id },
      data: { isRevoked: false, joinedCount: 60, requestedCount: 8 },
    });
    expect(
      await runner.runFor(context as never, 'SCHEDULE', { store }),
    ).toMatchObject({ status: 'SUCCEEDED' });
    expect((await plan(draft.id)).status).toBe('SCHEDULED');
    expect((await plan(draft.id)).lastError).toBeNull();
    expect((await plan(draft.id)).baselineTargetCounters).toMatchObject([
      { inviteLinkId: correctedLink.id, joinedCount: 60, requestedCount: 8 },
    ]);
    expect(await posts()).toHaveLength(0);
  });

  it('creates and activates a new promotion with an explicit own debt and no posts', async () => {
    const { plans } = setup();
    const target = { telegramChannelId: channels[2], inviteLinkId: linkId };
    const created = await plans.create('user', {
      kind: 'DIRECT_MUTUAL',
      title: 'Deferred VP',
      publisherChannelIds: [channels[0]],
      targets: [target],
      scheduledAt: at(30),
      publicationPost: {
        ...post(''),
        publisherPublications: [],
        publisherPlacements: [],
        partnerPostSource: 'CUSTOM',
        partnerPublications: [
          { id: 'partner', target, post: post('Ready'), placements: [] },
        ],
      },
      pendingPlacements: [
        { clientId: 'later', side: 'MINE', placements: slots([channels[0]]) },
      ],
    });
    const store = new CrossPromotionPlanPlacementStore(
      db as never,
      {} as never,
      {} as never,
    );
    expect(await store.activateDebtOnly(workspaceId, created.id)).toBe(true);
    const saved = await plan(created.id);
    expect(saved.status).toBe('SCHEDULED');
    expect(saved.pendingPlacements).toHaveLength(1);
    expect(await posts()).toHaveLength(0);
  });

  it.each([false, true])(
    'closes partner debt first in an active deferred promotion (own dismissed: %s)',
    async (dismissed) => {
      const { planId, pendingId } = await deferredDraft();
      const store = new CrossPromotionPlanPlacementStore(
        db as never,
        {} as never,
        {} as never,
      );
      expect(await store.activateDebtOnly(workspaceId, planId)).toBe(true);
      await db.crossPromotionPlan.update({
        where: { id: planId },
        data: { status: 'ACTIVE', scheduledAt: new Date(at(-1)) },
      });
      if (dismissed)
        await db.crossPromotionPendingPlacement.update({
          where: { id: pendingId },
          data: { dismissedAt: new Date() },
        });
      const partner = await db.crossPromotionPendingPlacement.create({
        data: {
          workspaceId,
          planId,
          clientId: 'partner-later',
          side: 'PARTNER',
          placements: [],
          targetChannelId: channels[2],
        },
      });
      const { service } = setup();
      await service.addPublication(
        'user',
        planId,
        partner.id,
        {
          post: post('New promo'),
          placements: [],
          target: { telegramChannelId: channels[2], inviteLinkId: linkId },
        },
        allowed,
      );
      const saved = await plan(planId);
      expect(saved.status).toBe('ACTIVE');
      expect(
        saved.pendingPlacements.find((item) => item.id === partner.id)
          ?.resolvedAt,
      ).not.toBeNull();
      expect(await posts()).toHaveLength(0);
    },
  );

  it('resumes only a deferred draft with an open own debt', async () => {
    const { planId, pendingId } = await deferredDraft();
    const { plans } = setup();
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(null),
      admit: jest.fn().mockResolvedValue({ job: { id: 'job' } }),
    };
    const admission = new CrossPromotionScheduleAdmissionService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      plans,
      jobs as never,
    );
    await admission.resume('user', planId, 'resume');
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({ total: 0 }),
    );
    await db.crossPromotionPendingPlacement.update({
      where: { id: pendingId },
      data: { dismissedAt: new Date() },
    });
    await expect(admission.resume('user', planId, 'again')).rejects.toThrow(
      'no posts to schedule',
    );
    await db.crossPromotionPendingPlacement.update({
      where: { id: pendingId },
      data: { dismissedAt: null },
    });
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { deferredOwnOnly: false },
    });
    await expect(admission.resume('user', planId, 'old-draft')).rejects.toThrow(
      'no posts to schedule',
    );
  });

  it.each(['SCHEDULED', 'COMPLETED'] as const)(
    'preserves lifecycle after closing partner debt in a %s deferred promotion',
    async (status) => {
      const { planId } = await deferredDraft();
      const store = new CrossPromotionPlanPlacementStore(
        db as never,
        {} as never,
        {} as never,
      );
      await store.activateDebtOnly(workspaceId, planId);
      if (status === 'COMPLETED')
        await db.crossPromotionPlan.update({
          where: { id: planId },
          data: {
            status,
            scheduledAt: new Date(at(-72)),
            trackingEndsAt: new Date(at(-24)),
          },
        });
      const partner = await db.crossPromotionPendingPlacement.create({
        data: {
          workspaceId,
          planId,
          clientId: 'partner-later',
          side: 'PARTNER',
          placements: [],
          targetChannelId: channels[2],
        },
      });
      await setup().service.addPublication(
        'user',
        planId,
        partner.id,
        {
          post: post('New promo'),
          placements: [],
          target: { telegramChannelId: channels[2], inviteLinkId: linkId },
        },
        allowed,
      );
      const saved = await plan(planId);
      expect(saved.status).toBe(status);
      if (status === 'SCHEDULED') {
        expect(saved.nextDueAt).not.toBeNull();
        await new CrossPromotionPlanLifecycleService(
          db as never,
          {} as never,
          {} as never,
        ).processDueActions(new Date(at(48)), 100);
        expect((await plan(planId)).status).toBe('ACTIVE');
      }
    },
  );

  it('refuses a new deferred promotion with a past start or own debt slot', async () => {
    const { plans } = setup();
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(null),
      admit: jest.fn(),
    };
    const admission = new CrossPromotionScheduleAdmissionService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      plans,
      jobs as never,
    );
    const target = { telegramChannelId: channels[2], inviteLinkId: linkId };
    const form = {
      kind: 'DIRECT_MUTUAL' as const,
      title: 'Past',
      publisherChannelIds: [channels[0]],
      targets: [target],
      scheduledAt: at(-30),
      publicationPost: {
        ...post(''),
        publisherPublications: [],
        publisherPlacements: [],
        partnerPostSource: 'CUSTOM' as const,
        partnerPublications: [
          { id: 'partner', target, post: post('Ready'), placements: [] },
        ],
      },
      pendingPlacements: [
        {
          clientId: 'later',
          side: 'MINE' as const,
          placements: slots([channels[0]], -30),
        },
      ],
    };
    await expect(
      admission.createAndSchedule('user', form, 'past-start'),
    ).rejects.toThrow();
    await expect(
      admission.createAndSchedule(
        'user',
        { ...form, scheduledAt: at(30) },
        'past-slot',
      ),
    ).rejects.toThrow();
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('activates only an explicit deferred draft and safely resumes after its debt is closed', async () => {
    const store = new CrossPromotionPlanPlacementStore(
      db as never,
      {} as never,
      {} as never,
    );
    const { plans } = setup();
    const { planId, pendingId } = await deferredDraft();
    const scheduling = await store.schedulingState(workspaceId, planId);
    await expect(
      plans.validateForScheduling('user', {
        ...scheduling.dto,
        pendingPlacements: [
          { clientId: 'own', side: 'MINE', placements: slots([channels[0]]) },
        ],
      } as never),
    ).rejects.toThrow();
    expect(await store.activateDebtOnly('another-workspace', planId)).toBe(
      false,
    );
    expect(await store.activateDebtOnly(workspaceId, planId)).toBe(true);
    const row = await plan(planId);
    expect(row.status).toBe('SCHEDULED');
    expect(row.nextDueAt?.getTime()).toBe(row.scheduledAt.getTime());
    expect(await posts()).toHaveLength(0);
    await db.crossPromotionPendingPlacement.update({
      where: { id: pendingId },
      data: { resolvedAt: new Date() },
    });
    expect(await store.activateDebtOnly(workspaceId, planId)).toBe(true);
  });

  it('runs and retries a real zero-step job without resolving Telegram providers', async () => {
    const { planId, pendingId } = await deferredDraft();
    const moduleRef = {
      resolve: jest.fn(),
      registerRequestByContextId: jest.fn(),
    };
    const job = new CrossPromotionScheduleJob(
      db as never,
      {} as never,
      {} as never,
      {} as never,
      moduleRef as never,
    );
    const context = {
      job: {
        id: 'job',
        workspaceId,
        actorUserId: 'user',
        subjectType: 'CROSS_PROMOTION_PLAN',
        subjectId: planId,
        payload: null,
        progressTotal: 0,
        deadlineAt: null,
        attemptCount: 1,
      },
      checkpoint: jest.fn(),
      progress: jest.fn(),
    };
    await expect(job.runFor(context as never)).resolves.toEqual({
      status: 'SUCCEEDED',
    });
    await db.crossPromotionPendingPlacement.update({
      where: { id: pendingId },
      data: { resolvedAt: new Date() },
    });
    await expect(job.runFor(context as never)).resolves.toEqual({
      status: 'SUCCEEDED',
    });
    expect(moduleRef.resolve).not.toHaveBeenCalled();
    expect(await posts()).toHaveLength(0);
  });

  it.each(['unmarked', 'dismissed', 'cancelled'])(
    'does not activate a %s draft',
    async (reason) => {
      const store = new CrossPromotionPlanPlacementStore(
        db as never,
        {} as never,
        {} as never,
      );
      const { planId, pendingId } = await deferredDraft();
      if (reason === 'unmarked')
        await db.crossPromotionPlan.update({
          where: { id: planId },
          data: { deferredOwnOnly: false },
        });
      if (reason === 'cancelled')
        await db.crossPromotionPlan.update({
          where: { id: planId },
          data: { status: 'CANCELLED' },
        });
      if (reason === 'dismissed')
        await db.crossPromotionPendingPlacement.update({
          where: { id: pendingId },
          data: { dismissedAt: new Date() },
        });
      expect(await store.activateDebtOnly(workspaceId, planId)).toBe(false);
      expect(await posts()).toHaveLength(0);
    },
  );

  it('starts an accepted zero-step job even when its scheduled instant has just passed', async () => {
    const store = new CrossPromotionPlanPlacementStore(
      db as never,
      {} as never,
      {} as never,
    );
    const { planId } = await deferredDraft();
    const due = new Date(at(-1));
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { scheduledAt: due },
    });
    expect(await store.activateDebtOnly(workspaceId, planId)).toBe(true);
    expect((await plan(planId)).nextDueAt?.getTime()).toBe(due.getTime());
  });

  it('serializes activation and dismissal without creating a post', async () => {
    const store = new CrossPromotionPlanPlacementStore(
      db as never,
      {} as never,
      {} as never,
    );
    const { service } = setup();
    for (let index = 0; index < 12; index++) {
      const { planId, pendingId } = await deferredDraft();
      const [activation] = await Promise.allSettled([
        store.activateDebtOnly(workspaceId, planId),
        service.dismiss('user', planId, pendingId),
      ]);
      expect(activation.status).toBe('fulfilled');
      const row = await plan(planId);
      expect(row.status).toBe(
        activation.status === 'fulfilled' && activation.value
          ? 'SCHEDULED'
          : 'DRAFT',
      );
      expect(await posts()).toHaveLength(0);
    }
  });

  it('keeps dismissal behind activation until the plan transaction commits', async () => {
    const { planId, pendingId } = await deferredDraft();
    const { service } = setup();
    let updated!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((resolve) => {
      updated = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const wrapped = new Proxy(db, {
      get(client, key) {
        if (key !== '$transaction')
          return Reflect.get(client, key, client) as unknown;
        return (
          run: (tx: Prisma.TransactionClient) => Promise<unknown>,
          options: object,
        ) =>
          client.$transaction(async (tx) => {
            const proxy = new Proxy(tx, {
              get(transaction, name) {
                if (name !== 'crossPromotionPlan')
                  return Reflect.get(transaction, name, transaction) as unknown;
                return new Proxy(transaction.crossPromotionPlan, {
                  get(delegate, method) {
                    if (method !== 'updateMany')
                      return Reflect.get(delegate, method, delegate) as unknown;
                    return async (
                      args: Prisma.CrossPromotionPlanUpdateManyArgs,
                    ) => {
                      const result = await delegate.updateMany(args);
                      if (result.count) {
                        updated();
                        await gate;
                      }
                      return result;
                    };
                  },
                });
              },
            });
            return run(proxy);
          }, options);
      },
    });
    const store = new CrossPromotionPlanPlacementStore(
      wrapped as never,
      {} as never,
      {} as never,
    );
    const activation = store.activateDebtOnly(workspaceId, planId);
    await Promise.race([
      reached,
      activation.then(() => {
        throw new Error('activation finished before the gate');
      }),
    ]);
    const dismissal = service.dismiss('user', planId, pendingId);
    const early = await Promise.race([
      dismissal.then(
        () => 'finished',
        () => 'finished',
      ),
      new Promise<string>((resolve) =>
        setTimeout(() => resolve('waiting'), 200),
      ),
    ]);
    release();
    expect(await activation).toBe(true);
    await expect(dismissal).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
    expect(early).toBe('waiting');
    expect((await plan(planId)).pendingPlacements[0].dismissedAt).toBeNull();
  });

  it('does not deadlock when a draft is deleted while its debt is dismissed', async () => {
    const { service, plans } = setup();
    for (let index = 0; index < 80; index++) {
      const { planId, pendingId } = await deferredDraft();
      const results = await Promise.allSettled([
        service.dismiss('user', planId, pendingId),
        plans.remove('user', planId),
      ]);
      expect(results.some((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      for (const result of results)
        if (result.status === 'rejected') {
          expect(String(result.reason)).not.toMatch(/deadlock|40P01/i);
          expect(result.reason as unknown).not.toMatchObject({
            response: { code: 'CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE' },
          });
        }
    }
  });

  it('does not deadlock when historical plans are merged while a debt is dismissed', async () => {
    const { service, plans } = setup();
    const crm = await db.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Partner' },
    });
    for (let index = 0; index < 150; index++) {
      const target = await seed({ start: -48, status: 'COMPLETED' });
      const source = await seed({ start: -72, status: 'COMPLETED' });
      await db.crossPromotionPlan.updateMany({
        where: { id: { in: [target.planId, source.planId] } },
        data: { status: 'DRAFT', advertiserId: crm.id },
      });
      const results = await Promise.allSettled([
        service.dismiss('user', source.planId, source.pendingId),
        plans.mergeHistorical('user', target.planId, source.planId),
      ]);
      expect(results.some((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      for (const result of results)
        if (result.status === 'rejected') {
          expect(String(result.reason)).not.toMatch(/deadlock|40P01/i);
          expect(result.reason as unknown).not.toMatchObject({
            response: { code: 'CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE' },
          });
        }
    }
  }, 30_000);

  it('combines the same two plans in opposite directions without deadlock or losing debts', async () => {
    const { plans } = setup();
    const crm = await db.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Partner' },
    });
    for (let index = 0; index < 12; index++) {
      const a = await seed({ start: -48, status: 'COMPLETED' });
      const b = await seed({ start: -72, status: 'COMPLETED' });
      await db.crossPromotionPlan.updateMany({
        where: { id: { in: [a.planId, b.planId] } },
        data: { advertiserId: crm.id },
      });
      const results = await Promise.allSettled([
        plans.mergeHistorical('user', a.planId, b.planId),
        plans.mergeHistorical('user', b.planId, a.planId),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      for (const result of results)
        if (result.status === 'rejected') {
          expect(String(result.reason)).not.toMatch(/deadlock|40P01/i);
          expect(result.reason as unknown).not.toMatchObject({
            response: { code: 'CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE' },
          });
        }
      const remaining = await db.crossPromotionPendingPlacement.findMany({
        where: { id: { in: [a.pendingId, b.pendingId] } },
      });
      expect(remaining).toHaveLength(2);
      expect(new Set(remaining.map((debt) => debt.planId)).size).toBe(1);
    }
  });

  it('merges the committed source content after waiting for its plan lock', async () => {
    const { plans } = setup();
    const crm = await db.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Partner' },
    });
    const target = await seed({ start: -48, status: 'COMPLETED' });
    const source = await seed({ start: -72, status: 'COMPLETED' });
    await db.crossPromotionPlan.updateMany({
      where: { id: { in: [target.planId, source.planId] } },
      data: { advertiserId: crm.id },
    });
    let updated!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((resolve) => {
      updated = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "CrossPromotionPlan" WHERE "id" = ${source.planId} FOR NO KEY UPDATE`;
        await tx.crossPromotionPlan.update({
          where: { id: source.planId },
          data: {
            publicationPost: {
              ...post('Updated'),
              publisherPublications: [
                {
                  id: 'first',
                  post: post('Updated'),
                  placements: slots([channels[0]], -72),
                },
              ],
            },
          },
        });
        updated();
        await gate;
      },
      { timeout: 10_000 },
    );
    await reached;
    const merging = plans.mergeHistorical('user', target.planId, source.planId);
    const early = await Promise.race([
      merging.then(
        () => 'finished',
        () => 'finished',
      ),
      new Promise<string>((resolve) =>
        setTimeout(() => resolve('waiting'), 200),
      ),
    ]);
    release();
    await holder;
    await merging;
    expect(early).toBe('waiting');
    const merged = (await plan(target.planId)).publicationPost as {
      publisherPublications: Array<{ post: { text: string } }>;
    };
    expect(
      merged.publisherPublications.some(
        (publication) => publication.post.text === 'Updated',
      ),
    ).toBe(true);
  }, 15_000);

  it('reports a busy plan when activation cannot obtain its lock', async () => {
    const { planId } = await deferredDraft();
    let locked!: () => void;
    let release!: () => void;
    const acquired = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "CrossPromotionPlan" WHERE "id" = ${planId} FOR NO KEY UPDATE`;
        locked();
        await gate;
      },
      { timeout: 10_000 },
    );
    await acquired;
    const store = new CrossPromotionPlanPlacementStore(
      db as never,
      {} as never,
      {} as never,
    );
    try {
      await expect(
        store.activateDebtOnly(workspaceId, planId),
      ).rejects.toMatchObject({
        response: { code: 'CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE' },
      });
    } finally {
      release();
      await holder;
    }
    expect(await store.activateDebtOnly(workspaceId, planId)).toBe(true);
  }, 15_000);

  it('adds one post per channel for two simultaneous requests, before the plan started', async () => {
    const { service } = setup();
    const { planId, pendingId } = await seed();

    const results = await Promise.allSettled([
      service.addPublication('user', planId, pendingId, added(), allowed),
      service.addPublication('user', planId, pendingId, added(), allowed),
    ]);

    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    const row = await plan(planId);
    expect(publications(row).map(({ id }) => id)).toEqual(['first', pendingId]);
    expect(row).toMatchObject({
      status: 'SCHEDULED',
      claimToken: null,
      publisherChannelIds: [channels[0], channels[1]],
    });
    expect(row.pendingPlacements[0].resolvedAt).not.toBeNull();
    expect(row.pendingPlacements[0].dismissedAt).toBeNull();
    expect(await posts()).toHaveLength(2);
    expect(row.placementPostIds).toHaveLength(3);

    // A late repeat of the same tap.
    await service.addPublication('user', planId, pendingId, added(), allowed);
    expect(await posts()).toHaveLength(2);
    expect((await plan(planId)).revision).toBe(row.revision);
  });

  it.each(['SCHEDULED', 'ACTIVE'] as const)(
    'adds the first own publication only once in %s when two requests race',
    async (status) => {
      const { service } = setup();
      const { planId, pendingId } = await seed({ status });
      await db.crossPromotionPlan.update({
        where: { id: planId },
        data: {
          publicationPost: {
            ...post(''),
            publisherPublications: [],
            publisherPlacements: [],
          },
          placementPostIds: [],
        },
      });
      const results = await Promise.allSettled([
        service.addPublication('user', planId, pendingId, added(), allowed),
        service.addPublication('user', planId, pendingId, added(), allowed),
      ]);
      expect(results.some((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      const row = await plan(planId);
      expect(publications(row).map(({ id }) => id)).toEqual([pendingId]);
      expect(row.pendingPlacements[0].resolvedAt).not.toBeNull();
      expect(await posts()).toHaveLength(2);
    },
  );

  it.each([
    [1, false],
    [2, false],
    [2, true],
  ] as const)(
    'handles %i future publications beside an unbound post (published: %s)',
    async (count, published) => {
      const { plans, telegram } = setup();
      const { planId } = await seed({
        status: 'COMPLETED',
        start: -2,
        side: 'PARTNER',
      });
      const unsent = await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channels[0],
          assignedMemberId,
          title: 'old',
          text: 'old',
          status: published ? 'PUBLISHED' : 'SCHEDULED',
          scheduledAt: new Date(at(1)),
        },
      });
      const old = (id: string, placementPostIds: unknown[]) => ({
        id,
        kind: 'DIRECT_MUTUAL',
        status: 'ACTIVE',
        advertiserId: 'a',
        scheduledAt: new Date(at(-2)),
        trackingEndsAt: null,
        publisherChannelIds: [channels[0]],
        partnerChannelIds: [],
        targets: [],
        publicationPost: post('Old'),
        placementPostIds,
        baselineTargetCounters: [],
        baselinePublisherSubscribers: [],
      });
      const merged = combineHistoricalPlans(
        old('1', [
          { telegramChannelId: channels[0], managedPostId: unsent.id },
        ]),
        old('2', []),
      );
      await db.crossPromotionPlan.update({
        where: { id: planId },
        data: {
          publicationPost: merged.publicationPost as never,
          placementPostIds: merged.placementPostIds as never,
        },
      });
      const scheduling = new CrossPromotionPlanSchedulingService(
        ...([
          plans,
          telegram,
          {
            ensureMutualPromotionGroup: () => Promise.resolve({ id: 'group' }),
          },
          {},
          {},
          {},
        ] as unknown as ConstructorParameters<
          typeof CrossPromotionPlanSchedulingService
        >),
      );
      const body = {
        kind: 'DIRECT_MUTUAL',
        title: 'VP',
        publisherChannelIds: [channels[0]],
        targets: [],
        scheduledAt: at(-2),
        publicationPost: {
          ...post('New'),
          publisherPublications: [
            {
              id: 'new',
              post: post('New'),
              placements: slots([channels[0]], 6),
            },
            ...(count === 2
              ? [
                  {
                    id: 'new-2',
                    post: post('New 2'),
                    placements: slots([channels[0]], 7),
                  },
                ]
              : []),
          ],
        },
      };
      const request = scheduling.addPlacements(
        'user',
        planId,
        body as never,
        allowed,
      );
      if (published) {
        await expect(request).resolves.toBeDefined();
        expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(count);
        expect(await posts()).toHaveLength(count + 1);
      } else {
        await expect(request).rejects.toMatchObject({
          response: { code: 'CROSS_PROMOTION_UNSENT_SLOT_CHANGE' },
        });
        expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
        expect(await posts()).toHaveLength(1);
      }
    },
  );

  it('closes own debt beside a uniquely bound legacy post without publication id', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed({ owed: [channels[0]] });
    const existing = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channels[0],
        assignedMemberId,
        title: 'First',
        text: 'First',
        status: 'SCHEDULED',
        scheduledAt: new Date(at(20)),
      },
    });
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: {
        placementPostIds: [
          { telegramChannelId: channels[0], managedPostId: existing.id },
        ],
      },
    });
    await service.addPublication(
      'user',
      planId,
      pendingId,
      { post: post('Second'), placements: slots([channels[0]], 30) },
      allowed,
    );
    expect((await plan(planId)).pendingPlacements[0].resolvedAt).not.toBeNull();
    expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(await posts()).toHaveLength(2);
  });

  it('activates and reads a debt-only promotion without a partner time', async () => {
    const { service, plans } = setup();
    const { planId, pendingId } = await seed({ start: -1 });
    expect((await plan(planId)).deferredOwnOnly).toBe(false);
    const target = {
      telegramChannelId: channels[2],
      promoId: null,
      inviteLinkId: linkId,
    };
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: {
        deferredOwnOnly: true,
        targets: [target],
        placementPostIds: [],
        nextDueAt: new Date(at(-1)),
        publicationPost: {
          ...post(''),
          publisherPublications: [],
          publisherPlacements: [],
          partnerPostSource: 'CUSTOM',
          partnerPublications: [
            { id: 'partner', target, post: post('Ready'), placements: [] },
          ],
        },
      },
    });
    await new CrossPromotionPlanLifecycleService(
      db as never,
      {} as never,
      {} as never,
    ).processDueActions(new Date());
    const read = new CrossPromotionPlanReadService(db as never);
    const row = await plan(planId);
    expect(row.status).toBe('ACTIVE');
    expect(row.nextDueAt).toBeNull();
    expect((await read.shape(workspaceId, row)).status).toBe('ACTIVE');
    expect(await posts()).toHaveLength(0);
    await plans.updateDetails('user', planId, { title: 'Edited' });
    expect((await plan(planId)).deferredOwnOnly).toBe(true);
    expect((await plan(planId)).pendingPlacements[0].resolvedAt).toBeNull();
    await service.dismiss('user', planId, pendingId);
    expect((await read.shape(workspaceId, await plan(planId))).status).toBe(
      'ACTIVE',
    );
  });

  it('keeps an active debt-only promotion active and wakes for its newly scheduled own post', async () => {
    const { planId, pendingId } = await seed({
      start: -1,
      status: 'ACTIVE',
      owed: [channels[0]],
    });
    const target = {
      telegramChannelId: channels[2],
      promoId: null,
      inviteLinkId: linkId,
    };
    const future = new Date(at(30));
    const scheduled = await db.telegramManagedPost.create({
      data: {
        workspaceId,
        telegramChannelId: channels[0],
        assignedMemberId,
        title: 'Own',
        text: 'Own',
        status: 'SCHEDULED',
        scheduledAt: future,
      },
    });
    await db.crossPromotionPendingPlacement.update({
      where: { id: pendingId },
      data: { resolvedAt: new Date() },
    });
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: {
        deferredOwnOnly: true,
        targets: [target],
        nextDueAt: new Date(at(-1)),
        placementPostIds: [
          {
            managedPostId: scheduled.id,
            telegramChannelId: channels[0],
            publicationId: pendingId,
          },
        ],
        publicationPost: {
          ...post('Own'),
          publisherPlacements: [],
          partnerPostSource: 'CUSTOM',
          publisherPublications: [
            {
              id: pendingId,
              post: post('Own'),
              placements: [
                {
                  telegramChannelId: channels[0],
                  scheduledAt: future.toISOString(),
                  deleteAt: at(54),
                },
              ],
            },
          ],
          partnerPublications: [
            { id: 'partner', target, post: post('Ready'), placements: [] },
          ],
        },
      },
    });
    await new CrossPromotionPlanLifecycleService(
      db as never,
      {} as never,
      {} as never,
    ).processDueActions(new Date());
    const row = await plan(planId);
    expect(row.status).toBe('ACTIVE');
    expect(row.nextDueAt?.getTime()).toBe(future.getTime());
    expect(
      (
        await new CrossPromotionPlanReadService(db as never).shape(
          workspaceId,
          row,
        )
      ).status,
    ).toBe('ACTIVE');
    expect(await posts()).toHaveLength(1);
  });

  it('closes the first own debt after the partner publication starts', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed({
      status: 'SCHEDULED',
      start: -1,
    });
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: {
        nextDueAt: new Date(Date.now() - 1_000),
        placementPostIds: [],
        publicationPost: {
          ...post(''),
          publisherPublications: [],
          publisherPlacements: [],
          partnerPublications: [
            {
              id: 'partner',
              post: post('Promo'),
              placements: slots([channels[2]], -1),
            },
          ],
        },
      },
    });
    await new CrossPromotionPlanLifecycleService(
      db as never,
      {} as never,
      {} as never,
    ).processDueActions(new Date());
    expect((await plan(planId)).status).toBe('ACTIVE');
    await service.addPublication('user', planId, pendingId, added(), allowed);
    expect((await plan(planId)).pendingPlacements[0].resolvedAt).not.toBeNull();
    expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(2);
    expect(telegram.deleteManagedPost).not.toHaveBeenCalled();
  });

  it('does not relax an active plan with configured posts whose links are missing', async () => {
    const { service } = setup();
    const { planId, pendingId } = await seed({ status: 'ACTIVE', start: -1 });
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { placementPostIds: [] },
    });
    await expect(
      service.addPublication('user', planId, pendingId, added(), allowed),
    ).rejects.toThrow();
    expect(await posts()).toHaveLength(0);
    expect((await plan(planId)).pendingPlacements[0].resolvedAt).toBeNull();
  });

  it('gives a completed plan its late post', async () => {
    const { service } = setup();
    const { planId, pendingId } = await seed({
      start: -48,
      status: 'COMPLETED',
    });
    await service.addPublication('user', planId, pendingId, added(), allowed);
    const row = await plan(planId);
    expect(row.status).toBe('ACTIVE');
    expect(row.nextDueAt).not.toBeNull();
    expect(publications(row)).toHaveLength(2);
  });

  it('keeps the whole publication pending when one channel is refused', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed();
    telegram.scheduleManagedPost
      .mockImplementationOnce(() => Promise.resolve({}))
      .mockRejectedValueOnce(new Error('refused'));

    await expect(
      service.addPublication('user', planId, pendingId, added(), allowed),
    ).rejects.toThrow('refused');

    const row = await plan(planId);
    expect(row).toMatchObject({ status: 'SCHEDULED', claimToken: null });
    expect(publications(row)).toHaveLength(1);
    expect(row.pendingPlacements[0]).toMatchObject({
      resolvedAt: null,
      dismissedAt: null,
      placementPostIds: [],
    });
    expect(await posts()).toHaveLength(0);
  });

  it('asks for every channel, a future time and the permission before anything is taken', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed();
    const add = (placements: ReturnType<typeof slots>, may = allowed) =>
      service.addPublication(
        'user',
        planId,
        pendingId,
        { post: post('Second'), placements },
        may,
      );
    await expect(add(slots([channels[0]]))).rejects.toThrow('every channel');
    await expect(
      add(slots([channels[0], channels[1]], -1)),
    ).rejects.toMatchObject({
      response: { code: 'TELEGRAM_POST_SCHEDULE_IN_PAST' },
    });
    await expect(
      add(slots([channels[0], channels[1]]), () =>
        Promise.reject(new Error('forbidden')),
      ),
    ).rejects.toThrow('forbidden');
    expect(telegram.createManagedPost).not.toHaveBeenCalled();
    expect((await plan(planId)).status).toBe('SCHEDULED');
  });

  it('takes the posts back when the publication was dropped meanwhile', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed({ owed: [channels[0]] });
    telegram.scheduleManagedPost.mockImplementationOnce(async () => {
      // While its post is being added, a drop is refused; one that slipped in
      // between the read and the write still wins over the publication.
      await expect(
        service.dismiss('user', planId, pendingId),
      ).rejects.toMatchObject({ status: 409 });
      return db.crossPromotionPendingPlacement.update({
        where: { id: pendingId },
        data: { dismissedAt: new Date() },
      });
    });
    await expect(
      service.addPublication(
        'user',
        planId,
        pendingId,
        { post: post('Second'), placements: slots([channels[0]]) },
        allowed,
      ),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
    const row = await plan(planId);
    expect(publications(row)).toHaveLength(1);
    expect(row.status).toBe('SCHEDULED');
    expect(await posts()).toHaveLength(0);
  });

  it('drops a publication without a post, once and for good', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed();
    await service.dismiss('user', planId, pendingId);
    await service.dismiss('user', planId, pendingId);
    expect((await plan(planId)).pendingPlacements[0]).toMatchObject({
      resolvedAt: null,
      dismissedAt: expect.any(Date) as Date,
    });
    await expect(
      service.addPublication('user', planId, pendingId, added(), allowed),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PENDING_CLOSED' },
    });
    expect(telegram.createManagedPost).not.toHaveBeenCalled();
  });

  describe('after a process that stopped halfway', () => {
    const interrupt = async (status: 'SCHEDULED' | 'PUBLISHED') => {
      const parts = setup();
      const ids = await seed({ owed: [channels[0]] });
      await parts.plans.claimAddition('user', ids.planId, ids.pendingId);
      const left = await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channels[0],
          assignedMemberId,
          title: 'left',
          text: 'left',
          status,
        },
      });
      await db.crossPromotionPendingPlacement.update({
        where: { id: ids.pendingId },
        data: {
          placementPostIds: [
            { telegramChannelId: channels[0], managedPostId: left.id },
          ],
        },
      });
      await db.crossPromotionPlan.update({
        where: { id: ids.planId },
        data: { updatedAt: new Date(Date.now() - 6 * 60_000) },
      });
      const add = () =>
        parts.service.addPublication(
          'user',
          ids.planId,
          ids.pendingId,
          { post: post('Second'), placements: slots([channels[0]]) },
          allowed,
        );
      return { ...parts, ...ids, left, add };
    };

    it('replaces the unsent post it left, so one goes out', async () => {
      const { add, left } = await interrupt('SCHEDULED');
      await add();
      const all = await posts();
      expect(all).toHaveLength(1);
      expect(all[0].id).not.toBe(left.id);
    });

    it('records the post that is out instead of sending another one', async () => {
      const { add, left, telegram, planId } = await interrupt('PUBLISHED');
      await add();
      expect((await posts()).map(({ id }) => id)).toEqual([left.id]);
      expect(telegram.createManagedPost).not.toHaveBeenCalled();
      const row = await plan(planId);
      expect(row.pendingPlacements[0].resolvedAt).not.toBeNull();
      // Its own text, not the one that was asked for now.
      expect(row.publicationPost).toMatchObject({
        publisherPublications: [{ id: 'first' }, { post: { title: 'left' } }],
      });
      expect(row.placementPostIds).toMatchObject([
        { managedPostId: 'sent' },
        { managedPostId: left.id },
      ]);
    });

    it('stays open for a drop while its post is out or cannot be removed', async () => {
      const out = await interrupt('PUBLISHED');
      const unsure = await interrupt('SCHEDULED');
      unsure.telegram.deleteManagedPost.mockRejectedValue(new Error('refused'));
      for (const { service, planId, pendingId, left } of [out, unsure]) {
        await expect(
          service.dismiss('user', planId, pendingId),
        ).rejects.toMatchObject({
          response: { code: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED' },
        });
        expect(await plan(planId)).toMatchObject({
          status: 'SCHEDULED',
          pendingPlacements: [
            {
              dismissedAt: null,
              resolvedAt: null,
              placementPostIds: [{ managedPostId: left.id }],
            },
          ],
        });
      }
      // Nor does the plan go away and leave that post behind.
      await expect(out.plans.remove('user', out.planId)).rejects.toMatchObject({
        status: 409,
      });
      expect(await out.plans.removalContext('user', out.planId)).toMatchObject({
        halfAdded: true,
      });
      expect(await posts()).toHaveLength(2);
    });

    it('takes the unsent post away with a dropped publication', async () => {
      const { service, planId, pendingId } = await interrupt('SCHEDULED');
      await service.dismiss('user', planId, pendingId);
      expect(await posts()).toHaveLength(0);
      expect((await plan(planId)).status).toBe('SCHEDULED');
    });
  });

  describe('after a process that stopped between two channels', () => {
    /** The first channel has its post, the second one none; the first is out if `out`. */
    const half = async (out: boolean) => {
      const parts = setup();
      const ids = await seed();
      const first = added();
      const stop = new Error('stopped');
      parts.telegram.scheduleManagedPost.mockImplementationOnce(
        async (_user, _channel, id, { scheduledAt }) => {
          await db.telegramManagedPost.update({
            where: { id },
            data: {
              status: 'SCHEDULED',
              scheduledAt: new Date(scheduledAt),
              deleteAfterHours: 24,
            },
          });
          // As if the process died: nothing below may clean up after it.
          await db.crossPromotionPlan.update({
            where: { id: ids.planId },
            data: { claimToken: `pending:${ids.pendingId}:${randomUUID()}` },
          });
          throw stop;
        },
      );
      await expect(
        parts.service.addPublication(
          'user',
          ids.planId,
          ids.pendingId,
          first,
          allowed,
        ),
      ).rejects.toBe(stop);
      const [left] = await posts();
      expect(left.telegramChannelId).toBe(channels[0]);
      const publishedAt = new Date(Date.now() - 2 * 60_000);
      if (out)
        await db.telegramManagedPost.update({
          where: { id: left.id },
          data: { status: 'PUBLISHED', publishedAt },
        });
      await db.crossPromotionPlan.update({
        where: { id: ids.planId },
        data: { updatedAt: new Date(Date.now() - 6 * 60_000) },
      });
      parts.telegram.createManagedPost.mockClear();
      return { ...parts, ...ids, first, left, publishedAt };
    };
    const channelsOf = (calls: unknown[][]) => calls.map((call) => call[1]);

    it.each([true, false])(
      'gives only the other channel its post (the first one out: %s)',
      async (out) => {
        const h = await half(out);
        const [one, two] = h.first.placements;
        // The time of a post that is out has passed; the form sends it as it was.
        const body = {
          ...h.first,
          placements: [out ? { ...one, scheduledAt: at(-1) } : one, two],
        };
        await h.service.addPublication(
          'user',
          h.planId,
          h.pendingId,
          body,
          allowed,
        );
        expect(channelsOf(h.telegram.createManagedPost.mock.calls)).toEqual([
          channels[1],
        ]);
        expect(h.telegram.deleteManagedPost).not.toHaveBeenCalled();
        const row = await plan(h.planId);
        expect(await posts()).toHaveLength(2);
        expect(row.placementPostIds).toMatchObject([
          { managedPostId: 'sent' },
          { managedPostId: h.left.id, publicationId: h.pendingId },
          { telegramChannelId: channels[1], publicationId: h.pendingId },
        ]);
        expect(publications(row)[1]).toMatchObject({
          id: h.pendingId,
          placements: [
            {
              telegramChannelId: channels[0],
              scheduledAt: out ? h.publishedAt.toISOString() : one.scheduledAt,
            },
            two,
          ],
        });
        expect(row.pendingPlacements[0].resolvedAt).not.toBeNull();
      },
    );

    it('takes another text for the other channel and keeps what went out', async () => {
      const h = await half(true);
      await h.service.addPublication(
        'user',
        h.planId,
        h.pendingId,
        { ...added(), post: post('Third') },
        allowed,
      );
      const row = await plan(h.planId);
      expect(row.publicationPost).toMatchObject({
        publisherPublications: [
          { id: 'first' },
          {
            post: { text: 'Second' },
            placements: [{ telegramChannelId: channels[0] }],
          },
          {
            id: h.pendingId,
            post: { text: 'Third' },
            placements: [{ telegramChannelId: channels[1] }],
          },
        ],
      });
      expect((await posts()).map(({ text }) => text).sort()).toEqual([
        'Second',
        'Third',
      ]);
    });

    it('keeps the post that is out when the other channel is refused, and finishes later', async () => {
      const h = await half(true);
      h.telegram.scheduleManagedPost.mockRejectedValueOnce(
        new Error('refused'),
      );
      const add = () =>
        h.service.addPublication(
          'user',
          h.planId,
          h.pendingId,
          added(),
          allowed,
        );
      await expect(add()).rejects.toThrow('refused');
      expect((await posts()).map(({ id }) => id)).toEqual([h.left.id]);
      expect((await plan(h.planId)).pendingPlacements[0]).toMatchObject({
        resolvedAt: null,
        placementPostIds: [{ managedPostId: h.left.id }],
      });
      await add();
      expect(await posts()).toHaveLength(2);
    });

    it('says so while the unsent post cannot be taken back, and works once it can', async () => {
      const h = await half(false);
      h.telegram.deleteManagedPost.mockRejectedValueOnce(new Error('refused'));
      const add = () =>
        h.service.addPublication(
          'user',
          h.planId,
          h.pendingId,
          { ...added(), post: post('Third') },
          allowed,
        );
      await expect(add()).rejects.toMatchObject({
        response: { code: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED' },
      });
      expect(h.telegram.createManagedPost).not.toHaveBeenCalled();
      await add();
      expect((await posts()).map(({ text }) => text)).toEqual([
        'Third',
        'Third',
      ]);
    });
  });

  it('releases the interrupted claim when a debt is dismissed before any post was made', async () => {
    const parts = setup();
    const ids = await seed();
    await parts.plans.claimAddition('user', ids.planId, ids.pendingId);
    await expect(
      parts.service.dismiss('user', ids.planId, ids.pendingId),
    ).rejects.toMatchObject({ status: 409 });
    await db.crossPromotionPlan.update({
      where: { id: ids.planId },
      data: { updatedAt: new Date(Date.now() - 6 * 60_000) },
    });
    await parts.service.dismiss('user', ids.planId, ids.pendingId);
    const saved = await plan(ids.planId);
    expect(saved).toMatchObject({
      status: 'SCHEDULED',
      claimToken: null,
      pendingPlacements: [{ placementPostIds: [] }],
    });
    expect(saved.pendingPlacements[0].dismissedAt).toBeInstanceOf(Date);
  });

  it('does not release an unrelated interrupted addition when a debt is dismissed', async () => {
    const parts = setup();
    const ids = await seed();
    const claim = await parts.plans.claimAddition('user', ids.planId);
    await db.crossPromotionPlan.update({
      where: { id: ids.planId },
      data: { updatedAt: new Date(Date.now() - 6 * 60_000) },
    });
    await parts.service.dismiss('user', ids.planId, ids.pendingId);
    const saved = await plan(ids.planId);
    expect(saved).toMatchObject({
      status: 'RESCHEDULING',
      claimToken: claim.token,
    });
    expect(saved.pendingPlacements[0].dismissedAt).toBeInstanceOf(Date);
  });

  it('does not clear a plan error when an empty debt is dismissed', async () => {
    const parts = setup();
    const ids = await seed();
    await db.crossPromotionPlan.update({
      where: { id: ids.planId },
      data: { lastError: 'Earlier failure' },
    });
    await parts.service.dismiss('user', ids.planId, ids.pendingId);
    expect(await plan(ids.planId)).toMatchObject({
      status: 'SCHEDULED',
      lastError: 'Earlier failure',
    });
  });

  it('releases a stale claim on a repeated dismissal after the debt was already closed', async () => {
    const parts = setup();
    const ids = await seed();
    await parts.plans.claimAddition('user', ids.planId, ids.pendingId);
    await db.crossPromotionPendingPlacement.update({
      where: { id: ids.pendingId },
      data: { dismissedAt: new Date() },
    });
    await db.crossPromotionPlan.update({
      where: { id: ids.planId },
      data: { updatedAt: new Date(Date.now() - 6 * 60_000) },
    });
    await parts.service.dismiss('user', ids.planId, ids.pendingId);
    expect(await plan(ids.planId)).toMatchObject({
      status: 'SCHEDULED',
      claimToken: null,
    });
  });

  it('lets another addition recover a stale claim after its debt was closed', async () => {
    const parts = setup();
    const ids = await seed();
    await parts.plans.claimAddition('user', ids.planId, ids.pendingId);
    await db.crossPromotionPendingPlacement.update({
      where: { id: ids.pendingId },
      data: { dismissedAt: new Date() },
    });
    await db.crossPromotionPlan.update({
      where: { id: ids.planId },
      data: { updatedAt: new Date(Date.now() - 6 * 60_000) },
    });
    const claim = await parts.plans.claimAddition('user', ids.planId);
    await parts.plans.releaseAddition('user', ids.planId, claim);
    expect(await plan(ids.planId)).toMatchObject({
      status: 'SCHEDULED',
      claimToken: null,
    });
  });

  describe('while a refused addition takes its posts back', () => {
    /** Two channels: the second one is refused, both posts are to be removed. */
    const refused = async () => {
      const parts = setup();
      const ids = await seed();
      const body = added();
      const add = () =>
        parts.service.addPublication(
          'user',
          ids.planId,
          ids.pendingId,
          body,
          allowed,
        );
      const schedule = parts.telegram.scheduleManagedPost;
      const refuseSecond = (before: (first: string) => Promise<unknown>) => {
        const real = schedule.getMockImplementation()!;
        schedule
          .mockImplementationOnce(real)
          .mockImplementationOnce(async () => {
            const [first] = await db.telegramManagedPost.findMany({
              where: { workspaceId, telegramChannelId: channels[0] },
            });
            await before(first.id);
            throw new Error('refused');
          });
      };
      const old = (data: { claimToken?: string } = {}) =>
        db.crossPromotionPlan.update({
          where: { id: ids.planId },
          data: { ...data, updatedAt: new Date(Date.now() - 6 * 60_000) },
        });
      const remove = parts.telegram.deleteManagedPost.getMockImplementation()!;
      return { ...parts, ...ids, add, refuseSecond, old, remove };
    };

    it('lets nobody take the plan over between two removals', async () => {
      const h = await refused();
      // Its five minutes have run out when the removals begin.
      h.refuseSecond(() => h.old());
      const others: unknown[] = [];
      h.telegram.deleteManagedPost.mockImplementation(async (...args) => {
        others.push(await h.add().catch((error: unknown) => error));
        await h.remove(...args);
        await h.old();
      });
      await expect(h.add()).rejects.toThrow('refused');
      expect(others).toHaveLength(2);
      for (const other of others) expect(other).toMatchObject({ status: 409 });
      expect(await posts()).toHaveLength(0);
      expect(await plan(h.planId)).toMatchObject({
        status: 'SCHEDULED',
        claimToken: null,
        pendingPlacements: [{ resolvedAt: null, placementPostIds: [] }],
      });
    });

    it('removes nothing more once the plan is taken over, and the next one adopts what is left', async () => {
      const h = await refused();
      const nextClaim = `pending:${h.pendingId}:${randomUUID()}`;
      h.refuseSecond(() => Promise.resolve());
      h.telegram.deleteManagedPost.mockImplementationOnce(async (...args) => {
        await h.remove(...args);
        await h.old({ claimToken: nextClaim });
      });
      await expect(h.add()).rejects.toThrow('refused');
      expect(h.telegram.deleteManagedPost).toHaveBeenCalledTimes(1);
      const [left, ...rest] = await posts();
      expect(rest).toHaveLength(0);
      expect(left.telegramChannelId).toBe(channels[0]);
      const held = await plan(h.planId);
      expect(held.claimToken).toBe(nextClaim);
      expect(held.pendingPlacements[0].placementPostIds).toContainEqual(
        expect.objectContaining({ managedPostId: left.id }),
      );

      h.telegram.createManagedPost.mockClear();
      await h.add();
      expect(
        h.telegram.createManagedPost.mock.calls.map(([, channel]) => channel),
      ).toEqual([channels[1]]);
      const all = await posts();
      expect(all).toHaveLength(2);
      expect(all.map(({ id }) => id)).toContain(left.id);
      expect((await plan(h.planId)).placementPostIds).toContainEqual(
        expect.objectContaining({ managedPostId: left.id }),
      );
    });

    it('does not write over the list of the one that took over', async () => {
      const h = await refused();
      h.refuseSecond(() => Promise.resolve());
      let removals = 0;
      h.telegram.deleteManagedPost.mockImplementation(async (...args) => {
        await h.remove(...args);
        if (++removals === 2) await h.old({ claimToken: 'another' });
      });
      await expect(h.add()).rejects.toThrow('refused');
      expect(
        (await plan(h.planId)).pendingPlacements[0].placementPostIds,
      ).toHaveLength(2);
    });

    it('leaves a post that went out meanwhile for the next attempt', async () => {
      const h = await refused();
      h.refuseSecond((id) =>
        db.telegramManagedPost.update({
          where: { id },
          data: { status: 'PUBLISHED', publishedAt: new Date() },
        }),
      );
      await expect(h.add()).rejects.toThrow('refused');
      const [left, ...rest] = await posts();
      expect(rest).toHaveLength(0);
      expect((await plan(h.planId)).pendingPlacements[0]).toMatchObject({
        resolvedAt: null,
        placementPostIds: [{ managedPostId: left.id }],
      });
      await h.add();
      expect(await posts()).toHaveLength(2);
    });
  });

  it('never hides a post when a drop and an addition meet', async () => {
    for (let round = 0; round < 8; round += 1) {
      const { service } = setup();
      const { planId, pendingId } = await seed();
      await Promise.allSettled([
        service.addPublication('user', planId, pendingId, added(), allowed),
        new Promise((resolve) => setTimeout(resolve, round * 4)).then(() =>
          service.dismiss('user', planId, pendingId),
        ),
      ]);
      const row = await plan(planId);
      const [pending] = row.pendingPlacements;
      expect(await posts()).toHaveLength(pending.resolvedAt ? 2 : 0);
      expect(Boolean(pending.resolvedAt)).not.toBe(
        Boolean(pending.dismissedAt),
      );
      expect(row.claimToken).toBeNull();
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
    }
  });

  it('rechecks a stale debt and removes its failed post before dropping it', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed();
    const before = await db.crossPromotionPendingPlacement.findFirst({
      where: { id: pendingId },
    });
    telegram.scheduleManagedPost.mockRejectedValueOnce(new Error('no'));
    telegram.deleteManagedPost.mockRejectedValueOnce(new Error('no'));
    await expect(
      service.addPublication('user', planId, pendingId, added(), allowed),
    ).rejects.toThrow('no');
    // The drop has read the row before the post was there and writes after it.
    const read = jest
      .spyOn(db.crossPromotionPendingPlacement, 'findFirst')
      .mockResolvedValueOnce(before);
    await service.dismiss('user', planId, pendingId);
    read.mockRestore();
    expect(
      (await plan(planId)).pendingPlacements[0].dismissedAt,
    ).toBeInstanceOf(Date);
    expect(await posts()).toHaveLength(0);
  });

  it('is not lost with a plan deleted by code that does not know it, and goes with the workspace', async () => {
    const { planId } = await seed();
    await expect(
      db.crossPromotionPlan.delete({ where: { id: planId } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    const other = await db.workspace.create({ data: { name: 'gone' } });
    await db.crossPromotionPendingPlacement.updateMany({
      where: { planId },
      data: { workspaceId: other.id },
    });
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { workspaceId: other.id },
    });
    await db.workspace.delete({ where: { id: other.id } });
    expect(
      await db.crossPromotionPendingPlacement.count({ where: { planId } }),
    ).toBe(0);
  });

  it('keeps recorded posts when only the answer failed', async () => {
    const { service, read } = setup();
    const { planId, pendingId } = await seed();
    read.shape.mockRejectedValueOnce(new Error('read failed'));
    await expect(
      service.addPublication('user', planId, pendingId, added(), allowed),
    ).rejects.toThrow('read failed');
    expect(await posts()).toHaveLength(2);
    expect(publications(await plan(planId))).toHaveLength(2);
  });

  it('gives the partner a promo with its link and sends nothing itself', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed({ side: 'PARTNER' });
    const body = { post: post('Promo'), placements: [] };
    await expect(
      service.addPublication('user', planId, pendingId, body, allowed),
    ).rejects.toThrow('promo');
    const target = { telegramChannelId: channels[2], inviteLinkId: linkId };
    await service.addPublication(
      'user',
      planId,
      pendingId,
      { ...body, target },
      () => Promise.reject(new Error('must not be asked')),
    );
    const row = await plan(planId);
    expect(row.targets).toEqual([target]);
    expect(row.publicationPost).toMatchObject({
      partnerPublications: [{ id: pendingId, target }],
    });
    expect(row.status).toBe('SCHEDULED');
    expect(row.pendingPlacements[0].resolvedAt).not.toBeNull();
    expect(telegram.createManagedPost).not.toHaveBeenCalled();
  });

  it('keeps a second partner promo with the same channel and link', async () => {
    const { service } = setup();
    const { planId, pendingId } = await seed({
      side: 'PARTNER',
      targetChannelId: channels[2],
    });
    const first = {
      clientId: 'first',
      telegramChannelId: channels[2],
      inviteLinkId: linkId,
    };
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { targets: [first] },
    });
    const second = { ...first, clientId: pendingId };
    await service.addPublication(
      'user',
      planId,
      pendingId,
      { post: post('Second promo'), placements: [], target: second },
      allowed,
    );
    expect((await plan(planId)).targets).toEqual([first, second]);
  });

  it('creates and reopens two independent promos of the same channel', async () => {
    const { plans } = setup();
    const otherLink = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: channels[2],
        name: 'Other',
        url: `https://t.me/+${randomUUID()}`,
      },
    });
    const targets = [
      {
        clientId: 'one',
        telegramChannelId: channels[2],
        inviteLinkId: linkId,
        customPost: post('One'),
      },
      {
        clientId: 'two',
        telegramChannelId: channels[2],
        inviteLinkId: otherLink.id,
        customPost: post('Two'),
      },
    ];
    const form = {
      kind: 'DIRECT_MUTUAL' as const,
      title: 'Two promos',
      publisherChannelIds: [channels[0]],
      targets,
      publicationPost: {
        ...post('Partner'),
        publisherPublications: [
          {
            id: 'mine',
            post: post('Partner'),
            placements: slots([channels[0]]),
          },
        ],
        partnerPublications: targets.map((target) => ({
          id: target.clientId,
          target,
          post: target.customPost,
          placements: [],
        })),
      },
      scheduledAt: at(30),
    };
    const created = (await plans.create('user', form)) as unknown as {
      id: string;
    };
    const reopened = (await plans.get('user', created.id)) as unknown as {
      targets: typeof targets;
      publicationPost: typeof form.publicationPost;
    };
    expect(reopened.targets).toEqual(targets);
    expect(reopened.publicationPost.partnerPublications).toMatchObject([
      { target: { clientId: 'one' }, post: { text: 'One' } },
      { target: { clientId: 'two' }, post: { text: 'Two' } },
    ]);
  });

  it('does not close a partner debt for a different channel in the same workspace', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed({
      side: 'PARTNER',
      targetChannelId: channels[0],
    });
    const target = { telegramChannelId: channels[2], inviteLinkId: linkId };
    await expect(
      service.addPublication(
        'user',
        planId,
        pendingId,
        { post: post('Promo'), placements: [], target },
        allowed,
      ),
    ).rejects.toThrow('channel of the pending publication');
    const row = await plan(planId);
    expect(row.targets).toEqual([]);
    expect(row.status).toBe('SCHEDULED');
    expect(row.pendingPlacements[0].resolvedAt).toBeNull();
    expect(telegram.createManagedPost).not.toHaveBeenCalled();
  });

  it('closes a channel-specific partner debt once under concurrent requests', async () => {
    const { service, telegram } = setup();
    const { planId, pendingId } = await seed({
      side: 'PARTNER',
      targetChannelId: channels[2],
    });
    const target = { telegramChannelId: channels[2], inviteLinkId: linkId };
    const body = { post: post('Promo'), placements: [], target };
    const results = await Promise.allSettled([
      service.addPublication('user', planId, pendingId, body, allowed),
      service.addPublication('user', planId, pendingId, body, allowed),
    ]);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    const row = await plan(planId);
    expect(row.targets).toEqual([target]);
    expect(row.publicationPost).toMatchObject({
      partnerPublications: [{ id: pendingId, target }],
    });
    expect(row.pendingPlacements[0].resolvedAt).not.toBeNull();
    expect(telegram.createManagedPost).not.toHaveBeenCalled();
  });

  it('is not reachable from another workspace', async () => {
    const { service } = setup();
    const { planId, pendingId } = await seed();
    await expect(
      service.addPublication('stranger', planId, pendingId, added(), allowed),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.dismiss('stranger', planId, pendingId),
    ).rejects.toThrow(NotFoundException);
  });

  it('survives a save and a rebuild of the plan, and goes with a deleted one', async () => {
    const { plans } = setup();
    const { planId } = await seed({ start: -48, status: 'ACTIVE' });
    const row = await plan(planId);
    const form = {
      kind: 'DIRECT_MUTUAL' as const,
      title: 'Renamed',
      publisherChannelIds: row.publisherChannelIds,
      targets: [],
      publicationPost: row.publicationPost as never,
      scheduledAt: row.scheduledAt.toISOString(),
    };
    await plans.updateCompleted('user', planId, form);
    // Saved without a live post it counts as completed; a rebuild takes an open one.
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { status: 'SCHEDULED' },
    });
    await plans.claimRescheduling('user', planId, form);
    const after = await plan(planId);
    expect(after.title).toBe('Renamed');
    expect(after.pendingPlacements).toMatchObject([
      { resolvedAt: null, dismissedAt: null },
    ]);
    await plans.remove('user', planId);
    expect(
      await db.crossPromotionPendingPlacement.count({ where: { planId } }),
    ).toBe(0);
  });

  it('moves to the plan another one is combined into', async () => {
    const { plans } = setup();
    const crm = await db.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Partner' },
    });
    const [target, source] = [
      await seed({ start: -48, status: 'COMPLETED' }),
      await seed({ start: -72, status: 'COMPLETED' }),
    ];
    await db.crossPromotionPlan.updateMany({
      where: { id: { in: [target.planId, source.planId] } },
      data: { advertiserId: crm.id },
    });
    await plans.mergeHistorical('user', target.planId, source.planId);
    expect(
      (await plan(target.planId)).pendingPlacements.map(({ id }) => id).sort(),
    ).toEqual([target.pendingId, source.pendingId].sort());
  });

  it('is saved with a new plan and shown while it is open', async () => {
    const { plans } = setup();
    const form = {
      kind: 'DIRECT_MUTUAL' as const,
      title: 'New',
      publisherChannelIds: [channels[0]],
      targets: [],
      publicationPost: {
        ...post('First'),
        publisherPublications: [
          {
            id: 'first',
            post: post('First'),
            placements: slots([channels[0]]),
          },
        ],
      },
      scheduledAt: at(30),
    };
    const mine = {
      clientId: 'x',
      side: 'MINE' as const,
      placements: slots([channels[1]]),
    };
    await expect(
      plans.create('user', {
        ...form,
        pendingPlacements: [{ ...mine, placements: [] }],
      }),
    ).rejects.toThrow('each of its channels once');
    await expect(
      plans.create('user', {
        ...form,
        kind: 'OWN_CHANNELS',
        pendingPlacements: [mine],
      }),
    ).rejects.toThrow('Only a mutual promotion');
    const { id } = (await plans.create('user', {
      ...form,
      pendingPlacements: [
        mine,
        {
          clientId: 'y',
          side: 'PARTNER',
          placements: [],
          targetChannelId: channels[2],
        },
      ],
    })) as unknown as { id: string };
    expect((await plan(id)).pendingPlacements).toMatchObject([
      { workspaceId, side: 'MINE', placements: mine.placements },
      { side: 'PARTNER', targetChannelId: channels[2] },
    ]);
  });

  it('adds a pending publication once when a draft is scheduled twice', async () => {
    const { plans } = setup();
    const { planId, pendingId } = await seed();
    const admission = new CrossPromotionScheduleAdmissionService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      } as never,
      plans,
      {
        findReplay: () => Promise.resolve(null),
        assertSubjectIdle: () => Promise.resolve(),
        admit: ({ prepare }: { prepare: (tx: unknown) => Promise<void> }) =>
          db.$transaction((tx) => prepare(tx)),
      } as never,
    );
    const row = await plan(planId);
    const form = {
      kind: 'DIRECT_MUTUAL' as const,
      title: 'VP',
      publisherChannelIds: row.publisherChannelIds,
      targets: [],
      publicationPost: row.publicationPost as never,
      scheduledAt: row.scheduledAt.toISOString(),
      pendingPlacements: [
        {
          clientId: 'form-2',
          side: 'MINE' as const,
          placements: slots([channels[1]]),
        },
      ],
    };
    await admission.reschedule('user', planId, form, 'key-1');
    // The job failed and gave the plan back; the same form is sent again.
    await db.crossPromotionPlan.update({
      where: { id: planId },
      data: { status: 'DRAFT', claimToken: null, claimType: null },
    });
    await admission.reschedule('user', planId, form, 'key-2');

    const open = await openPendingByPlan(db as never, workspaceId, [planId]);
    expect(open.get(planId)).toHaveLength(2);
    expect(open.get(planId)?.map(({ id }) => id)).toContain(pendingId);
    await db.crossPromotionPendingPlacement.update({
      where: { id: pendingId },
      data: { dismissedAt: new Date() },
    });
    // A closed one leaves the list; the reader keeps to its workspace.
    expect(
      (await openPendingByPlan(db as never, workspaceId, [planId])).get(planId),
    ).toMatchObject([
      { side: 'MINE', placements: form.pendingPlacements[0].placements },
    ]);
    expect((await openPendingByPlan(db as never, 'other', [planId])).size).toBe(
      0,
    );
  });
});
