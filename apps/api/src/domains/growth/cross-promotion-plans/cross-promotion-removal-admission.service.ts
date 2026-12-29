import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { REMOVAL_KIND } from './cross-promotion-removal-job';

const SUBJECT = 'CROSS_PROMOTION_PLAN';

/**
 * Accepts the deletion of a plan as a job. The plan itself is the key of the
 * request: a repeat while it is being removed, or after that, by anyone who
 * may delete it, is answered with the same job. Only a removal that failed or
 * was stopped is started anew.
 */
@Injectable()
export class CrossPromotionRemovalAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly plans: CrossPromotionPlansService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  /** `id` is for a tab opened before the job flow: it drops the card by it. */
  async remove(
    userId: string,
    id: string,
  ): Promise<WorkspaceJobAdmission & { id: string }> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    try {
      const plan = await this.plans.removalContext(userId, id);
      const admission = await this.jobs.admit({
        workspaceId,
        actorUserId: userId,
        kind: REMOVAL_KIND,
        idempotencyKey: randomUUID(),
        fingerprint: { planId: id },
        subject: { type: SUBJECT, id, title: plan.title },
        total: Math.max(1, plan.placementCount),
        phase: 'DELETING',
        // Publications are served first: a removal never takes their place.
        deadlineAt: null,
      });
      return { id, ...admission };
    } catch (error) {
      // The plan is gone or busy: maybe with the very removal asked for.
      const known = await this.prisma.workspaceJob.findFirst({
        where: {
          workspaceId,
          kind: REMOVAL_KIND,
          subjectType: SUBJECT,
          subjectId: id,
          status: { in: ['QUEUED', 'RUNNING', 'SUCCEEDED'] },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (!known) throw error;
      return { id, job: await this.jobs.get(userId, known.id), replayed: true };
    }
  }
}
