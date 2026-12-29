import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { ResponseCacheService } from '../../../common/response-cache.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRegistry } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceJobRunner } from '../../operations/workspace-jobs/workspace-job-runner.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionRemovalAdmissionService } from './cross-promotion-removal-admission.service';
import { CrossPromotionRemovalJob } from './cross-promotion-removal-job';

const url = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = url ? describe : describe.skip;
const AT = new Date('2100-01-01T10:00:00.000Z');
type Message = { id: string; date: string; text: string };

/** 10049: real queue, admission and removal; only Telegram is a stand-in. */
integration('removal of promotions with scheduled posts in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let assignedMemberId: string;
  let sequence = 0;
  /** What Telegram still holds, and every message it was told to cancel. */
  const queue = new Map<string, Message>();
  const cancelled: string[] = [];
  const refused = new Set<string>();
  /** Telegram answers only when a test lets it. */
  let telegram: () => Promise<unknown> = () => Promise.resolve();
  const processes: { stop: () => Promise<void> }[] = [];

  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url!).hostname))
      throw new Error('Integration database must be local');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    userId = (
      await db.user.create({
        data: {
          email: `vp-removal-${randomUUID()}@example.invalid`,
          passwordHash: 'fixture',
          name: 'Synthetic QA',
        },
      })
    ).id;
  });
  beforeEach(async () => {
    workspaceId = (
      await db.workspace.create({ data: { name: '10049 local fixture' } })
    ).id;
    assignedMemberId = (
      await db.workspaceMember.create({ data: { workspaceId, userId } })
    ).id;
    telegram = () => Promise.resolve();
    cancelled.length = 0;
    refused.clear();
    queue.clear();
  });
  afterEach(async () => {
    await Promise.all(processes.splice(0).map((it) => it.stop()));
    await db.workspace.delete({ where: { id: workspaceId } });
  });
  afterAll(async () => {
    await db?.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  /** One API process: its own queue runner over the shared database. */
  function start() {
    const prisma = db as unknown as PrismaService;
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
    } as never;
    const plans = new CrossPromotionPlansService(
      prisma,
      workspace,
      {} as never,
      {} as never,
      {} as never,
    );
    const deletion = new TelegramManagedPostRemoteDeletionService(
      prisma,
      {} as never,
      {
        connectedAccount: () => Promise.resolve({}),
        accountCredentials: () => ({}),
        mtprotoChannelReference: () => ({}),
      } as never,
      {
        getScheduledMessagesByIds: ({ messageIds }: { messageIds: string[] }) =>
          Promise.resolve(messageIds.flatMap((id) => queue.get(id) ?? [])),
        deleteScheduledPost: async ({
          messageIds,
        }: {
          messageIds: string[];
        }) => {
          await telegram();
          if (messageIds.some((id) => refused.has(id)))
            throw new Error('Telegram refused');
          cancelled.push(...messageIds);
          messageIds.forEach((id) => queue.delete(id));
        },
      } as never,
      {} as never,
      {} as never,
    );
    const registry = new WorkspaceJobRegistry();
    const cache = new ResponseCacheService();
    const services = new Map<unknown, unknown>([
      [CrossPromotionPlansService, plans],
      [TelegramManagedPostRemoteDeletionService, deletion],
    ]);
    new CrossPromotionRemovalJob(prisma, registry, {
      registerRequestByContextId: () => undefined,
      resolve: (provider: unknown) => Promise.resolve(services.get(provider)),
    } as never).onModuleInit();
    const runner = new WorkspaceJobRunner(prisma, registry, cache);
    const jobs = new WorkspaceJobsService(
      prisma,
      workspace,
      registry,
      runner,
      cache,
    );
    const admission = new CrossPromotionRemovalAdmissionService(
      prisma,
      workspace,
      plans,
      jobs,
    );
    const api = {
      wake: () => runner.wake(),
      stop: () => runner.drainForShutdown(),
      remove: (id: string) => admission.remove(userId, id),
      ended: async (id: string) => {
        for (;;) {
          const job = await jobs.get(userId, id);
          if (job.finishedAt) return job;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      },
    };
    processes.push(api);
    return api;
  }

  /** A plan with four native scheduled posts in each of two channels. */
  async function promotion() {
    const placementPostIds: object[] = [];
    const messages: string[] = [];
    for (const title of ['A', 'B']) {
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title, telegramChatId: `-100${++sequence}` },
      });
      for (let index = 0; index < 4; index += 1) {
        const id = String(++sequence);
        messages.push(id);
        queue.set(id, { id, date: AT.toISOString(), text: 'Post' });
        const post = await db.telegramManagedPost.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            assignedMemberId,
            title: 'Post',
            text: 'Post',
            status: 'SCHEDULED',
            scheduleMode: 'TELEGRAM_NATIVE',
            scheduledAt: AT,
            sourceId: 'account',
            sourceType: 'MTPROTO',
            telegramScheduledMessageIds: [id],
          },
        });
        placementPostIds.push({
          telegramChannelId: channel.id,
          managedPostId: post.id,
        });
      }
    }
    const plan = await db.crossPromotionPlan.create({
      data: {
        workspaceId,
        kind: 'DIRECT_MUTUAL',
        status: 'SCHEDULED',
        title: `ZZ-10049 ${randomUUID()}`,
        targets: [],
        publicationPost: {},
        placementPostIds,
        scheduledAt: AT,
        createdByUserId: userId,
      },
    });
    return { id: plan.id, messages };
  }
  const left = async () => ({
    plans: await db.crossPromotionPlan.count({ where: { workspaceId } }),
    posts: await db.telegramManagedPost.count({ where: { workspaceId } }),
  });

  it('answers before Telegram does, for two promotions at once and for every repeat', async () => {
    const api = start();
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => (answer = resolve));
    telegram = () => slow;
    const [one, two] = [await promotion(), await promotion()];

    const [first, second, twin] = await Promise.all([
      api.remove(one.id),
      api.remove(two.id),
      api.remove(one.id),
    ]);
    const repeat = await api.remove(one.id);

    // Telegram has not answered once, and nothing is lost meanwhile.
    expect(cancelled).toEqual([]);
    expect(await left()).toEqual({ plans: 2, posts: 16 });
    expect([twin.job.id, repeat.job.id]).toEqual([first.job.id, first.job.id]);
    expect(second.job.id).not.toBe(first.job.id);

    answer();
    for (const { job } of [first, second])
      expect(await api.ended(job.id)).toMatchObject({
        status: 'SUCCEEDED',
        progress: { completed: 8, total: 8, failed: 0 },
      });
    expect([...cancelled].sort()).toEqual(
      [...one.messages, ...two.messages].sort(),
    );
    expect(await left()).toEqual({ plans: 0, posts: 0 });

    // Asked once more when all is done: the outcome, not an error.
    expect((await api.remove(one.id)).job).toMatchObject({
      id: first.job.id,
      status: 'SUCCEEDED',
    });
    expect(cancelled).toHaveLength(16);
  }, 30_000);

  it('keeps the promotion with the post Telegram refused, until a person asks again', async () => {
    const api = start();
    const { id, messages } = await promotion();
    refused.add(messages[2]);

    const { job } = await api.remove(id);
    expect(await api.ended(job.id)).toMatchObject({
      status: 'FAILED',
      error: { code: 'CROSS_PROMOTION_REMOVAL_UNCONFIRMED' },
      progress: { completed: 7, total: 8, failed: 1 },
    });
    expect((await left()).plans).toBe(1);
    expect([...queue.keys()]).toEqual([messages[2]]);

    refused.clear();
    const again = await api.remove(id);
    expect(again.job.id).not.toBe(job.id);
    expect((await api.ended(again.job.id)).status).toBe('SUCCEEDED');
    expect(new Set(cancelled).size).toBe(cancelled.length);
    expect(await left()).toEqual({ plans: 0, posts: 0 });
  }, 30_000);

  it('is finished by the next process after a deploy, with no post cancelled twice', async () => {
    const old = start();
    const { id, messages } = await promotion();
    let reached!: () => void;
    let answer!: () => void;
    const asked = new Promise<void>((resolve) => (reached = resolve));
    const slow = new Promise<void>((resolve) => (answer = resolve));
    telegram = () => {
      reached();
      return slow;
    };
    const { job } = await old.remove(id);
    await asked;
    const stopping = old.stop();
    answer();
    await stopping;
    expect(cancelled.length).toBeLessThan(8);
    expect((await left()).plans).toBe(1);

    const next = start();
    next.wake();
    expect((await next.ended(job.id)).status).toBe('SUCCEEDED');
    expect([...cancelled].sort()).toEqual([...messages].sort());
    expect(await left()).toEqual({ plans: 0, posts: 0 });
  }, 30_000);
});
