import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { WorkspaceJobRegistry } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { activatePlanJob } from './cross-promotion-plan-lock';
import { CrossPromotionScheduleAdmissionService } from './cross-promotion-schedule-admission.service';

const url = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = url ? describe : describe.skip;

integration('resuming a draft on PostgreSQL', () => {
  it('rotates the owner atomically and leaves it unchanged on replay or a busy subject', async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Tests require a disposable localhost database');
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const workspace = await db.workspace.create({
      data: { name: 'ZZ-9937-resume-local' },
    });
    try {
      const dto = {
        kind: 'DIRECT_MUTUAL',
        title: 'Promotion',
        publisherChannelIds: ['channel'],
        targets: [],
        scheduledAt: '2100-01-01T10:00:00.000Z',
        publicationPost: {
          title: 'Post',
          text: 'Post',
          publisherPlacements: [
            {
              telegramChannelId: 'channel',
              scheduledAt: '2100-01-01T10:00:00.000Z',
            },
          ],
        },
      };
      const plan = await db.crossPromotionPlan.create({
        data: {
          workspaceId: workspace.id,
          kind: 'DIRECT_MUTUAL',
          status: 'DRAFT',
          title: dto.title,
          targets: [],
          publicationPost: dto.publicationPost,
          scheduledAt: new Date(dto.scheduledAt),
          createdByUserId: 'test',
          claimToken: 'old-owner',
        },
      });
      const registry = new WorkspaceJobRegistry();
      registry.register({
        kind: 'cross_promotion.schedule',
        authorize: () => Promise.resolve(true),
        exclusive: (item, write) => activatePlanJob(db as never, item, write),
        run: () => Promise.resolve({ status: 'SUCCEEDED' }),
      });
      const workspaceService = {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspace.id),
      };
      const jobs = new WorkspaceJobsService(
        db as never,
        workspaceService as never,
        registry,
        { wake: () => undefined } as never,
        new ResponseCacheService(),
      );
      const admission = new CrossPromotionScheduleAdmissionService(
        db as never,
        workspaceService as never,
        { resumeSchedulingContext: () => Promise.resolve({ dto }) } as never,
        jobs,
      );
      const first = await admission.resume('user', plan.id, 'resume-key-1');
      const stored = await db.workspaceJob.findUniqueOrThrow({
        where: { id: first.job.id },
      });
      const owner = (stored.payload as { resumeClaimToken: string })
        .resumeClaimToken;
      expect(owner).not.toBe('old-owner');
      expect(
        (
          await db.crossPromotionPlan.findUniqueOrThrow({
            where: { id: plan.id },
          })
        ).claimToken,
      ).toBe(owner);
      await expect(
        admission.resume('user', plan.id, 'resume-key-1'),
      ).resolves.toMatchObject({ replayed: true });
      await expect(
        admission.resume('user', plan.id, 'resume-key-2'),
      ).rejects.toMatchObject({
        response: { code: 'WORKSPACE_JOB_SUBJECT_BUSY' },
      });
      expect(
        (
          await db.crossPromotionPlan.findUniqueOrThrow({
            where: { id: plan.id },
          })
        ).claimToken,
      ).toBe(owner);
      // A duplicate reaches validation before the first admission finishes.
      // Its transaction starts after the first job has left DRAFT.
      const racePlan = await db.crossPromotionPlan.create({
        data: {
          workspaceId: workspace.id,
          kind: 'DIRECT_MUTUAL',
          status: 'DRAFT',
          title: dto.title,
          targets: [],
          publicationPost: dto.publicationPost,
          scheduledAt: new Date(dto.scheduledAt),
          createdByUserId: 'test',
        },
      });
      let firstCopyStarted = false;
      const racingPlans = {
        resumeSchedulingContext: async () => {
          if (!firstCopyStarted) {
            firstCopyStarted = true;
            await racedAdmission.resume('user', racePlan.id, 'resume-race-1');
            await db.crossPromotionPlan.update({
              where: { id: racePlan.id },
              data: { status: 'SCHEDULED' },
            });
          }
          return { dto };
        },
      };
      const racedAdmission = new CrossPromotionScheduleAdmissionService(
        db as never,
        workspaceService as never,
        racingPlans as never,
        jobs,
      );
      await expect(
        racedAdmission.resume('user', racePlan.id, 'resume-race-1'),
      ).resolves.toMatchObject({ replayed: true });
      expect(
        await db.workspaceJob.count({
          where: { workspaceId: workspace.id, subjectId: racePlan.id },
        }),
      ).toBe(1);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.$disconnect();
    }
  });
});
