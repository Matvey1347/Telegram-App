import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import type { PrismaService } from '../../../prisma/prisma.service';
import { TelegramManagedPostRemoteDeleteExecutor } from '../../telegram/telegram-channels/telegram-managed-post-remote-delete-executor.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { claimAddition } from './cross-promotion-addition-claim';
import { saveCompletedPlan } from './cross-promotion-completed-save';
import { CrossPromotionPlanLifecycleService } from './cross-promotion-plan-lifecycle.service';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const HOUR = 3_600_000;
const iso = (hours: number) =>
  new Date(Date.now() + hours * HOUR).toISOString();

/** The removal time belongs to the plan, not to the post, and can be moved too. */
integration('Mutual promotion moved while its posts are removed', () => {
  let db: PrismaClient;
  let userId: string;
  const workspaceIds: string[] = [];

  beforeAll(async () => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Requires an explicitly configured localhost database');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
    userId = (
      await db.user.create({
        data: {
          email: `vp-moved-${randomUUID()}@example.invalid`,
          passwordHash: 'fixture',
          name: 'Synthetic QA',
        },
      })
    ).id;
  });
  afterEach(async () => {
    await db.workspace.deleteMany({
      where: { id: { in: workspaceIds.splice(0) } },
    });
  });
  afterAll(async () => {
    await db?.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  /** A running promotion whose post in each of two channels is due. */
  async function world() {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Synthetic workspace', primaryCurrency: 'UAH' },
    });
    workspaceIds.push(workspaceId);
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId },
    });
    const account = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Synthetic account',
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
      },
    });
    const posts: Array<{ id: string; telegramChannelId: string }> = [];
    for (const number of ['1', '2']) {
      const channel = await db.telegramChannel.create({
        data: {
          workspaceId,
          title: `Channel ${number}`,
          adminLinks: {
            create: {
              workspaceId,
              telegramUserAccountIntegrationId: account.id,
            },
          },
        },
      });
      posts.push(
        await db.telegramManagedPost.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            title: 'Promotion',
            text: 'Promotion',
            assignedMemberId: member.id,
            status: 'PUBLISHED',
            publishedAt: new Date(iso(-25)),
            telegramMessageIds: [`77700${number}`],
            telegramRemoteStatus: 'PUBLISHED',
          },
        }),
      );
    }
    /** `deleteAt` of each channel, as an edit of the plan writes them. */
    const terms = (...deleteAt: Array<string | null>) =>
      ({
        title: 'Promotion',
        text: 'Promotion',
        imageUrls: [],
        buttonRows: [],
        publisherPublications: [
          {
            id: 'p1',
            post: { title: 'Promotion', text: 'Promotion' },
            placements: posts.map((post, index) => ({
              telegramChannelId: post.telegramChannelId,
              scheduledAt: iso(-25),
              deleteAt: deleteAt[index],
            })),
          },
        ],
      }) as Prisma.InputJsonValue;
    const plan = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        kind: 'DIRECT_MUTUAL',
        status: 'ACTIVE',
        title: 'Synthetic promotion',
        targets: [],
        publicationPost: terms(iso(-1), iso(-1)),
        placementPostIds: posts.map((post) => ({
          telegramChannelId: post.telegramChannelId,
          managedPostId: post.id,
          publicationId: 'p1',
        })),
        scheduledAt: new Date(iso(-25)),
        nextDueAt: new Date(iso(-1)),
        botPublicationConfirmedAt: new Date(iso(-24)),
        createdByUserId: userId,
      },
    });
    const change = (data: Prisma.CrossPromotionPlanUncheckedUpdateInput) =>
      db.crossPromotionPlan.update({ where: { id: plan.id }, data });

    /** The real save of a promotion that has started, claimed or not. */
    const save = (
      publicationPost: Prisma.InputJsonValue,
      claim?: Awaited<ReturnType<typeof claimAddition>>,
    ) =>
      saveCompletedPlan(
        db as PrismaService,
        { shape: () => undefined } as never,
        workspaceId,
        plan.id,
        {
          kind: 'DIRECT_MUTUAL',
          title: 'Synthetic promotion',
          targets: [],
          scheduledAt: plan.scheduledAt.toISOString(),
          publisherChannelIds: posts.map((post) => post.telegramChannelId),
          publicationPost,
        } as never,
        { links: [], claim },
      );
    const claim = () =>
      claimAddition(db as PrismaService, workspaceId, plan.id);
    const giveBack = (held: Awaited<ReturnType<typeof claim>>) =>
      new CrossPromotionPlanPlacementStore(
        db as PrismaService,
        {} as never,
        {} as never,
      ).releaseAddition(workspaceId, plan.id, held);

    /** `meanwhile` runs once, after the pass has chosen the posts. */
    const run = async (
      meanwhile: () => Promise<unknown>,
      telegram: () => Promise<unknown> = () => Promise.resolve(),
    ) => {
      const requests: number[] = [];
      let changed: Promise<unknown> | undefined;
      const access = {
        botTokenForSource: () => Promise.resolve('synthetic'),
        botChatId: () => '-1001',
      } as never;
      const bot = {
        call: async (_: string, __: string, body: { message_ids: number[] }) => {
          requests.push(...body.message_ids);
          await telegram();
        },
        deleteMessage: () => telegram(),
      } as never;
      const deletion = new TelegramManagedPostRemoteDeletionService(
        db as PrismaService,
        {
          sourcesForChannel: async () => {
            await (changed ??= meanwhile());
            return [
              {
                sourceType: 'BOT',
                sourceId: 'source',
                permissions: { canDeleteMessages: true },
              },
            ];
          },
        } as never,
        access,
        {} as never,
        {} as never,
        new TelegramManagedPostRemoteDeleteExecutor(access, bot, {} as never),
      );
      const outcome = await new CrossPromotionPlanLifecycleService(
        db as PrismaService,
        deletion,
        {} as never,
      ).processDueActions();
      return { outcome, requests: requests.sort() };
    };
    const stored = () =>
      db.crossPromotionPlan.findUniqueOrThrow({ where: { id: plan.id } });
    const removed = async () =>
      (
        await db.telegramManagedPost.findMany({
          where: { workspaceId, telegramRemoteStatus: 'AUTO_DELETED' },
        })
      ).map((post) => post.telegramMessageIds[0]);
    return {
      posts,
      terms,
      change,
      claim,
      giveBack,
      save,
      run,
      stored,
      removed,
    };
  }

  it('keeps both posts when the promotion is prolonged', async () => {
    const { terms, change, run, stored, removed } = await world();
    const later = iso(24);
    const { outcome, requests } = await run(() =>
      change({
        publicationPost: terms(later, later),
        nextDueAt: new Date(later),
      }),
    );
    expect(requests).toEqual([]);
    expect(outcome).toMatchObject({ completed: 0, retried: 0 });
    expect(await removed()).toEqual([]);
    expect(await stored()).toMatchObject({
      status: 'ACTIVE',
      nextDueAt: new Date(later),
      lastError: null,
    });
  });

  it.each([
    ['prolonged', iso(24)],
    ['left for good', null],
  ])('removes the other channel when one is %s', async (_, term) => {
    const { terms, change, run, stored, removed } = await world();
    const { requests } = await run(() =>
      change({ publicationPost: terms(term, iso(-1)) }),
    );
    expect(requests).toEqual([777002]);
    expect(await removed()).toEqual(['777002']);
    expect(await stored()).toMatchObject(
      term
        ? { status: 'ACTIVE', nextDueAt: new Date(term) }
        : { status: 'COMPLETED', nextDueAt: null },
    );
  });

  it.each([
    ['taken by a reschedule', { status: 'RESCHEDULING' as const }],
    ['cancelled', { status: 'CANCELLED' as const }],
  ])('leaves the posts of a promotion %s to that change', async (_, data) => {
    const { change, run, stored, removed } = await world();
    const { requests } = await run(() => change(data));
    expect(requests).toEqual([]);
    expect(await removed()).toEqual([]);
    expect(await stored()).toMatchObject(data);
  });

  it('removes the posts on time when only the name changed', async () => {
    const { change, run, stored, removed } = await world();
    const { requests } = await run(() => change({ title: 'New name' }));
    expect(requests).toEqual([777001, 777002]);
    expect((await removed()).sort()).toEqual(['777001', '777002']);
    expect(await stored()).toMatchObject({ status: 'COMPLETED' });
  });

  it('records no failure when Telegram refuses a post prolonged meanwhile', async () => {
    const { terms, change, run, stored } = await world();
    const later = iso(24);
    let prolonged: Promise<unknown> | undefined;
    const { outcome } = await run(
      () => Promise.resolve(),
      async () => {
        await (prolonged ??= change({
          publicationPost: terms(later, later),
          nextDueAt: new Date(later),
        }));
        throw new Error('Too Many Requests');
      },
    );
    expect(outcome).toMatchObject({ retried: 0 });
    expect(await stored()).toMatchObject({
      status: 'ACTIVE',
      nextDueAt: new Date(later),
      lastError: null,
    });
  });

  it('comes back for the post an edit left due while it held the promotion', async () => {
    const { terms, claim, save, run, stored, removed } = await world();
    let held: Awaited<ReturnType<typeof claim>> | undefined;
    const first = await run(async () => (held = await claim()));
    expect(first.requests).toEqual([]);

    await save(terms(null, iso(-1)), held);
    expect((await stored()).nextDueAt!.getTime()).toBeLessThanOrEqual(
      Date.now(),
    );
    const second = await run(() => Promise.resolve());
    expect(second.requests).toEqual([777002]);
    expect(await removed()).toEqual(['777002']);
  });

  it('asks for a new pass when a failed edit gives the promotion back', async () => {
    const { claim, giveBack, run, removed } = await world();
    let held: Awaited<ReturnType<typeof claim>> | undefined;
    await run(async () => (held = await claim()));
    const woken = jest.fn();
    scheduledTaskWakeNotifier.on('changed', woken);
    await giveBack(held!);
    scheduledTaskWakeNotifier.off('changed', woken);
    expect(woken).toHaveBeenCalledWith('mutual_promotion.lifecycle');
    await run(() => Promise.resolve());
    expect((await removed()).sort()).toEqual(['777001', '777002']);
  });

  it('comes back after an edit saved before a removal is repeated', async () => {
    const { change, terms, save, run, removed } = await world();
    await change({ nextDueAt: new Date(Date.now() + 60_000) });
    await save(terms(iso(24), iso(-1)));
    await run(() => Promise.resolve());
    expect(await removed()).toEqual(['777002']);
  });

  it('does not remove a post whose past term is only written into history', async () => {
    const { change, terms, save, run, stored, removed } = await world();
    await change({
      status: 'COMPLETED',
      nextDueAt: null,
      publicationPost: terms(null, iso(-1)),
    });
    await save(terms(iso(-2), iso(-1)));
    expect((await stored()).nextDueAt).toBeNull();
    await run(() => Promise.resolve());
    expect(await removed()).toEqual([]);
  });

  it('counts no retry for a post that left the promotion meanwhile', async () => {
    const { posts, change, run, stored, terms } = await world();
    const later = iso(24);
    // The post is replaced before the deletion reads it.
    const find = db.telegramManagedPost.findMany.bind(db.telegramManagedPost);
    let reads = 0;
    const spy = jest
      .spyOn(db.telegramManagedPost, 'findMany')
      .mockImplementation(((args: never) =>
        (async () => {
          if ((reads += 1) === 2) {
            await change({
              publicationPost: terms(later, later),
              placementPostIds: [],
              nextDueAt: new Date(later),
            });
            await db.telegramManagedPost.delete({ where: { id: posts[0].id } });
          }
          return find(args);
        })()) as never);
    const { outcome, requests } = await run(() => Promise.resolve());
    spy.mockRestore();
    expect(requests).toEqual([]);
    expect(outcome).toMatchObject({ retried: 0 });
    expect((await stored()).lastError).toBeNull();
  });

  it.each([
    ['the only change, saved twice', null],
    ['saved while another post waits for its removal', iso(-1)],
  ])('keeps a live post whose past term is %s', async (_, other) => {
    const { posts, change, terms, save, run, stored, removed } = await world();
    await change({
      publicationPost: terms(null, other),
      ...(other ? {} : { status: 'COMPLETED', nextDueAt: null }),
    });
    const past = iso(-2);
    await save(terms(past, other));
    await save(terms(past, other));
    await run(() => Promise.resolve());
    expect(await removed()).toEqual(other ? ['777002'] : []);

    // A new term is a real one again.
    if (!other) {
      await save(terms(iso(1), null));
      expect((await stored()).placementPostIds).toEqual(
        posts.map((post) => ({
          telegramChannelId: post.telegramChannelId,
          managedPostId: post.id,
          publicationId: 'p1',
        })),
      );
    }
  });

  it('asks for a pass at the future term an edit has set', async () => {
    const { terms, claim, save, run } = await world();
    let held: Awaited<ReturnType<typeof claim>> | undefined;
    await run(async () => (held = await claim()));
    const woken = jest.fn();
    scheduledTaskWakeNotifier.on('changed', woken);
    await save(terms(iso(24), iso(24)), held);
    scheduledTaskWakeNotifier.off('changed', woken);
    expect(woken).toHaveBeenCalledWith('mutual_promotion.lifecycle');
  });
});
