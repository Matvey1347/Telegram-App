import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { type Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { CrossPromotionPendingPlacementsService } from './cross-promotion-pending-placements.service';
import { openPendingByPlan } from './cross-promotion-pending-placement';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';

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
    db = new PrismaClient({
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
          payload: { title: string; text: string },
          options: {
            onCreated: (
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
                status: 'DRAFT',
              },
            });
            await options.onCreated(tx, row.id);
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
  }: {
    start?: number;
    status?: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED';
    side?: 'MINE' | 'PARTNER';
    owed?: string[];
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
      await parts.plans.claimAddition('user', ids.planId);
      const left = await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channels[0],
          assignedMemberId,
          title: 'left',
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

    it('sends nothing again when that post may be out', async () => {
      const { add, left, service, planId, pendingId } =
        await interrupt('PUBLISHED');
      await expect(add()).rejects.toMatchObject({
        response: { code: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED' },
      });
      expect((await posts()).map(({ id }) => id)).toEqual([left.id]);
      await service.dismiss('user', planId, pendingId);
      expect(await posts()).toHaveLength(1);
    });

    it('takes the unsent post away with a dropped publication', async () => {
      const { service, planId, pendingId } = await interrupt('SCHEDULED');
      await service.dismiss('user', planId, pendingId);
      expect(await posts()).toHaveLength(0);
      expect((await plan(planId)).status).toBe('SCHEDULED');
    });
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
