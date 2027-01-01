import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Prisma, PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionRescheduleJob } from './cross-promotion-reschedule-job';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';
import { CrossPromotionScheduleJob } from './cross-promotion-schedule-job';
import type { ScheduleCrossPromotionPlanDto } from './dto';

const connection = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connection ? describe : describe.skip;

const at = (hours: number) =>
  new Date(Date.now() + hours * 3_600_000).toISOString();
const post = (text: string) => ({
  title: '',
  text,
  imageUrls: [],
  buttonRows: [],
});

integration('a saved plan with deferred own posts, on PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let own: string;
  let target: {
    telegramChannelId: string;
    inviteLinkId: string;
    promoId: null;
  };

  beforeAll(async () => {
    const url = new URL(connection!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('Tests require a disposable localhost database');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connection! }),
    });
    await db.$connect();
    workspaceId = (
      await db.workspace.create({ data: { name: `replace-${randomUUID()}` } })
    ).id;
    userId = (
      await db.user.create({
        data: {
          email: `replace-${randomUUID()}@example.invalid`,
          name: 'Replacement fixture',
          passwordHash: 'unusable-test-fixture',
        },
      })
    ).id;
    const assignedMemberId = (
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
    const ids: string[] = [];
    for (const title of ['publisher', 'promoted']) {
      const channel = await db.telegramChannel.create({
        data: {
          workspaceId,
          title,
          assignedMemberId,
          currentSubscribersCount: 50,
        },
      });
      ids.push(channel.id);
      await db.telegramChannelAdminLink.create({
        data: {
          workspaceId,
          telegramChannelId: channel.id,
          telegramUserAccountIntegrationId: account.id,
        },
      });
    }
    const link = await db.telegramInviteLink.create({
      data: {
        workspaceId,
        telegramChannelId: ids[1],
        name: 'Link',
        url: `https://t.me/+${randomUUID()}`,
        joinedCount: 7,
      },
    });
    own = ids[0];
    target = {
      telegramChannelId: ids[1],
      inviteLinkId: link.id,
      promoId: null,
    };
  });

  afterEach(async () => {
    await db.crossPromotionPendingPlacement.deleteMany({
      where: { workspaceId },
    });
    await db.crossPromotionPlan.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    if (workspaceId) await db.workspace.delete({ where: { id: workspaceId } });
    if (userId) await db.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  const slot = (hours = 30) => ({
    telegramChannelId: own,
    scheduledAt: at(hours),
    deleteAt: at(hours + 24),
  });
  const mine = (clientId: string, hours = 30) => ({
    clientId,
    side: 'MINE' as const,
    placements: [slot(hours)],
  });
  /** The form with these own posts ready; without any it is deferred only. */
  const form = (
    ready: string[],
    extra: Partial<ScheduleCrossPromotionPlanDto> = {},
  ): ScheduleCrossPromotionPlanDto => ({
    kind: 'DIRECT_MUTUAL',
    title: 'VP',
    publisherChannelIds: [own],
    targets: [target],
    scheduledAt: at(30),
    publicationPost: {
      ...post(ready[0] ?? ''),
      publisherPublications: ready.map((text, index) => ({
        id: `publisher-${index + 1}`,
        post: post(text),
        placements: [slot()],
      })),
      publisherPlacements: ready.length ? [slot()] : [],
      partnerPostSource: 'CUSTOM',
      partnerPublications: [
        { id: 'partner', target, post: post('Ready'), placements: [] },
      ],
    },
    ...extra,
  });

  const store = () =>
    new CrossPromotionPlanPlacementStore(db as never, {} as never, {} as never);
  const setup = () => {
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    };
    const admit = jest.fn(
      (input: { prepare: (tx: unknown) => Promise<void>; total: number }) =>
        db.$transaction((tx) => input.prepare(tx)),
    );
    const plans = new CrossPromotionPlansService(
      db as never,
      workspace as never,
      { shape: (_: string, row: unknown) => Promise.resolve(row) } as never,
      {} as never,
      {} as never,
    );
    const admission = new CrossPromotionScheduleAdmissionService(
      db as never,
      workspace as never,
      plans,
      {
        findReplay: () => Promise.resolve(null),
        assertSubjectIdle: () => Promise.resolve(),
        admit,
      } as never,
    );
    return { plans, admission, admit };
  };
  const plan = (id: string) =>
    db.crossPromotionPlan.findUniqueOrThrow({
      where: { id },
      include: { pendingPlacements: { orderBy: { createdAt: 'asc' } } },
    });
  const open = async (id: string) =>
    (await plan(id)).pendingPlacements.filter(
      (item) => !item.resolvedAt && !item.dismissedAt,
    );
  const draft = (
    data: Partial<Prisma.CrossPromotionPlanUncheckedCreateInput>,
  ) =>
    db.crossPromotionPlan.create({
      data: {
        workspaceId,
        kind: 'DIRECT_MUTUAL',
        status: 'DRAFT',
        title: 'Saved',
        targets: [],
        publicationPost: { ...post(''), formDraft: { title: 'Saved' } },
        scheduledAt: new Date(at(30)),
        createdByUserId: userId,
        ...data,
      },
    });
  /** The job of a taken plan: no old posts here, so it starts the plan. */
  const runJob = (id: string) => {
    const schedule = new CrossPromotionScheduleJob(
      db as never,
      {} as never,
      { resolve: () => Promise.resolve(null) } as never,
      {} as never,
      {} as never,
    );
    const context = {
      job: {
        id: 'job',
        workspaceId,
        actorUserId: userId,
        subjectId: id,
        payload: null,
        progressTotal: 0,
      },
      checkpoint: jest.fn(),
      progress: jest.fn(),
    } as never;
    return new CrossPromotionRescheduleJob(
      db as never,
      {} as never,
      {} as never,
      schedule,
    ).run(context, {
      store: schedule.placementStore(),
      remoteDeletion: {} as never,
      posts: {} as never,
      schedule: (inner) => schedule.runFor(inner),
    });
  };
  /** A deferred-only plan whose job was cancelled before it started the plan. */
  const cancelled = async () => {
    const { id } = await setup().plans.create(
      userId,
      form([], { pendingPlacements: [mine('publisher-1')] }),
    );
    return { id, pendingId: (await open(id))[0].id };
  };

  it('starts a saved form draft whose own post is deferred', async () => {
    const { admission, admit } = setup();
    const { id } = await draft({});

    await admission.reschedule(
      userId,
      id,
      form([], { pendingPlacements: [mine('later')], replacedPendingIds: [] }),
      'start',
    );
    expect(admit).toHaveBeenCalledWith(expect.objectContaining({ total: 0 }));
    await expect(runJob(id)).resolves.toEqual({ status: 'SUCCEEDED' });

    const row = await plan(id);
    expect(row).toMatchObject({
      status: 'SCHEDULED',
      deferredOwnOnly: true,
      placementPostIds: [],
      // Joins counted before the start are not arrivals of this promotion.
      baselineTargetCounters: [
        { inviteLinkId: target.inviteLinkId, joinedCount: 7 },
      ],
      baselinePublisherSubscribers: [
        { telegramChannelId: own, subscribersCount: 50 },
      ],
    });
    expect(await open(id)).toHaveLength(1);
  });

  it('leaves no debt behind when the deferred post is filled after a cancelled start', async () => {
    const { admission } = setup();
    const { id, pendingId } = await cancelled();

    await admission.reschedule(
      userId,
      id,
      form(['Own post'], { replacedPendingIds: [pendingId] }),
      'filled',
    );

    expect(await open(id)).toEqual([]);
    expect((await plan(id)).deferredOwnOnly).toBe(false);
    // A late run of the cancelled job must not start the plan without its post.
    await store().finishCleanup(workspaceId, id, (await plan(id)).revision);
    expect(await store().activateDebtOnly(workspaceId, id)).toBe(false);
  });

  it('keeps the debts a form does not name, as the classic window saves', async () => {
    const { admission } = setup();
    const { id, pendingId } = await cancelled();

    await admission.reschedule(userId, id, form(['Own post']), 'classic');

    expect((await open(id)).map((item) => item.id)).toEqual([pendingId]);
    expect((await plan(id)).deferredOwnOnly).toBe(true);
  });

  it('replaces a debt saved by the failed first try of the same form', async () => {
    const { admission } = setup();
    const { id } = await draft({});
    const named = { replacedPendingIds: ['publisher-1'] };
    await admission.reschedule(
      userId,
      id,
      form([], { pendingPlacements: [mine('publisher-1')], ...named }),
      'first',
    );
    await store().finishCleanup(workspaceId, id, (await plan(id)).revision);

    await admission.reschedule(userId, id, form(['Own post'], named), 'second');

    expect(await open(id)).toEqual([]);
  });

  it('refuses a form whose debt was closed elsewhere, and changes nothing', async () => {
    const { admission } = setup();
    const { id, pendingId } = await cancelled();
    await db.crossPromotionPendingPlacement.update({
      where: { id: pendingId },
      data: { dismissedAt: new Date() },
    });

    await expect(
      admission.reschedule(
        userId,
        id,
        form(['Own post'], { replacedPendingIds: [pendingId] }),
        'stale',
      ),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
    expect((await plan(id)).status).toBe('DRAFT');
  });

  it.each([
    [
      'replaced by another window',
      async (id: string, pendingId: string) => {
        await setup().admission.reschedule(
          userId,
          id,
          form([], {
            pendingPlacements: [mine('other')],
            replacedPendingIds: [pendingId],
          }),
          'other',
        );
        await store().finishCleanup(workspaceId, id, (await plan(id)).revision);
        return [pendingId];
      },
    ],
    [
      'added after the form was opened',
      async (id: string, pendingId: string) => {
        await db.crossPromotionPendingPlacement.create({
          data: { ...mine('added'), workspaceId, planId: id },
        });
        return [pendingId];
      },
    ],
    [
      'saved by the first try under a changed client id',
      async (id: string, pendingId: string) => {
        await db.crossPromotionPendingPlacement.update({
          where: { id: pendingId },
          data: { clientId: `publisher-1-${randomUUID()}` },
        });
        return ['publisher-1'];
      },
    ],
  ])('refuses a form that misses a debt %s', async (_, change) => {
    const { admission } = setup();
    const { id, pendingId } = await cancelled();
    const replacedPendingIds = await change(id, pendingId);
    const before = await open(id);

    await expect(
      admission.reschedule(
        userId,
        id,
        form(['Own post'], { replacedPendingIds }),
        'stale',
      ),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
    expect(await open(id)).toEqual(before);
    expect((await plan(id)).status).toBe('DRAFT');
  });

  it('keeps a new partner deferral that carries the client id of a dropped one', async () => {
    const { admission } = setup();
    const { id, pendingId } = await cancelled();
    const partner = {
      clientId: 'partner-1',
      side: 'PARTNER' as const,
      targetChannelId: target.telegramChannelId,
      placements: [],
    };
    await db.crossPromotionPendingPlacement.create({
      data: { ...partner, workspaceId, planId: id, dismissedAt: new Date() },
    });

    // Saved twice: the second try of the same form adds nothing.
    for (const replacedPendingIds of [[pendingId], []]) {
      await admission.reschedule(
        userId,
        id,
        form(['Own post'], {
          pendingPlacements: [partner],
          replacedPendingIds,
        }),
        `partner-${replacedPendingIds.length}`,
      );
      await store().finishCleanup(workspaceId, id, (await plan(id)).revision);
    }

    expect(await open(id)).toMatchObject([{ side: 'PARTNER' }]);
  });

  it('refuses to replace a debt whose post may still go out', async () => {
    const { admission } = setup();
    const { id, pendingId } = await cancelled();
    await db.crossPromotionPendingPlacement.update({
      where: { id: pendingId },
      data: {
        placementPostIds: [{ telegramChannelId: own, managedPostId: 'left' }],
      },
    });

    await expect(
      admission.reschedule(
        userId,
        id,
        form(['Own post'], { replacedPendingIds: [pendingId] }),
        'halfway',
      ),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_HELD' },
    });
    expect(await open(id)).toHaveLength(1);
  });

  it('saves a new deferral that carries the client id of a dropped one', async () => {
    const { admission } = setup();
    const { id, pendingId } = await cancelled();
    await db.crossPromotionPendingPlacement.update({
      where: { id: pendingId },
      data: { dismissedAt: new Date() },
    });

    await admission.reschedule(
      userId,
      id,
      form([], {
        pendingPlacements: [mine('publisher-1')],
        replacedPendingIds: ['publisher-1'],
      }),
      'again',
    );

    expect(await open(id)).toHaveLength(1);
  });

  it('takes the plan once for two forms that replace the same debt', async () => {
    const { admission } = setup();
    const { id, pendingId } = await cancelled();
    const results = await Promise.allSettled([
      admission.reschedule(
        userId,
        id,
        form(['Own post'], { replacedPendingIds: [pendingId] }),
        'one',
      ),
      admission.reschedule(
        userId,
        id,
        form([], {
          pendingPlacements: [mine(pendingId)],
          replacedPendingIds: [pendingId],
        }),
        'two',
      ),
    ]);

    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
    const filled = results[0].status === 'fulfilled';
    expect(await open(id)).toHaveLength(filled ? 0 : 1);
    expect((await plan(id)).deferredOwnOnly).toBe(!filled);
  });

  it('refuses a deferred slot in the past and a draft with nothing deferred', async () => {
    const { admission } = setup();
    const { id } = await draft({});
    await expect(
      admission.reschedule(
        userId,
        id,
        form([], { pendingPlacements: [mine('later', -1)] }),
        'past',
      ),
    ).rejects.toMatchObject({
      response: { code: 'TELEGRAM_POST_SCHEDULE_IN_PAST' },
    });
    await expect(
      admission.reschedule(userId, id, form([]), 'empty'),
    ).rejects.toThrow('Publication post is empty');
    await expect(
      admission.publishNow(
        userId,
        id,
        form([], { pendingPlacements: [mine('later')] }),
        'now',
      ),
    ).rejects.toThrow('Publication post is empty');
    expect((await plan(id)).status).toBe('DRAFT');
  });
});
