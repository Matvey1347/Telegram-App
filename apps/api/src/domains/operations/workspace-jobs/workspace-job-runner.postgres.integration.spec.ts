import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { ResponseCacheService } from '../../../common/response-cache.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import { WorkspaceJobRunner } from './workspace-job-runner.service';

const url = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = url ? describe : describe.skip;

integration('workspace jobs across a rolling deployment in PostgreSQL', () => {
  it('continues a handed-back job without repeating its completed step', async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Integration database must be local');
    }
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const workspace = await db.workspace.create({
      data: { name: '10044 local fixture' },
    });
    let release!: () => void;
    let started!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const completed = new Set<number>();
    const calls: number[] = [];
    const makeRunner = () => {
      const registry = new WorkspaceJobRegistry();
      registry.register({
        kind: 'cross_promotion.schedule',
        authorize: () => Promise.resolve(true),
        run: async ({ checkpoint, progress }) => {
          for (let step = 1; step <= 2; step += 1) {
            if (completed.has(step)) continue;
            await checkpoint();
            calls.push(step);
            if (step === 1) {
              started();
              await blocked;
            }
            completed.add(step);
            await progress({ phase: 'CREATING_POSTS', completed: step });
          }
          return { status: 'SUCCEEDED' };
        },
      });
      return new WorkspaceJobRunner(
        db as unknown as PrismaService,
        registry,
        new ResponseCacheService(),
      );
    };
    const next = makeRunner();
    const old = makeRunner();
    try {
      next.onApplicationBootstrap();
      // Wait until the initial empty drain has actually queried the database.
      await new Promise((resolve) => setTimeout(resolve, 500));
      const job = await db.workspaceJob.create({
        data: {
          workspaceId: workspace.id,
          actorUserId: 'local-fixture',
          kind: 'cross_promotion.schedule',
          idempotencyKey: '10044-local',
          payloadHash: 'local',
          phase: 'VALIDATING',
          progressTotal: 2,
        },
      });
      old.wake();
      await firstStarted;
      const stopping = old.drainForShutdown();
      release();
      await stopping;
      expect(
        (await db.workspaceJob.findUniqueOrThrow({ where: { id: job.id } }))
          .status,
      ).toBe('QUEUED');
      await new Promise((resolve) => setTimeout(resolve, 61_000));
      expect(
        (await db.workspaceJob.findUniqueOrThrow({ where: { id: job.id } }))
          .status,
      ).toBe('SUCCEEDED');
      expect(calls).toEqual([1, 2]);
    } finally {
      release();
      await Promise.all([old.drainForShutdown(), next.drainForShutdown()]);
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.$disconnect();
    }
  }, 80_000);
});
