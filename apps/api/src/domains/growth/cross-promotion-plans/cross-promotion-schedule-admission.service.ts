import { createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import {
  badRequest,
  notFound,
} from '../../../common/http/structured-http-error';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { stableJson } from '../../operations/workspace-jobs/workspace-job-fingerprint';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import { crossPromotionScheduleSteps } from './cross-promotion-schedule-job';
import type { CreateCrossPromotionPlanDto } from './dto';

const KIND = 'cross_promotion.schedule';
const SUBJECT = 'CROSS_PROMOTION_PLAN';

/**
 * Accepts the scheduling of a cross-promotion plan as a job: a fast request
 * that saves the plan, creates the job and answers before any post exists.
 * The posts are made by `CrossPromotionScheduleJob`.
 */
@Injectable()
export class CrossPromotionScheduleAdmissionService {
  private readonly store: CrossPromotionPlanPlacementStore;

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly plans: CrossPromotionPlansService,
    private readonly jobs: WorkspaceJobsService,
    readService: CrossPromotionPlanReadService,
    publicationPostResolver: CrossPromotionPublicationPostResolverService,
  ) {
    this.store = new CrossPromotionPlanPlacementStore(
      prisma,
      readService,
      publicationPostResolver,
    );
  }

  /** Saves a new plan and starts the job that creates its posts. */
  async createAndSchedule(
    userId: string,
    dto: CreateCrossPromotionPlanDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    // A validated body is a class instance; the job layer compares plain data.
    const fingerprint: unknown = JSON.parse(JSON.stringify(dto));
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: KIND,
      idempotencyKey,
      fingerprint,
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const steps = this.futureSteps(dto);
    // The plan and the job are two writes. The plan's id comes from the
    // request, so a repeat after a stop between them finds its own plan
    // instead of being refused as a duplicate of it.
    const id = `cps${createHash('sha256')
      .update(stableJson([workspaceId, idempotencyKey, fingerprint]))
      .digest('hex')
      .slice(0, 22)}`;
    const saved = () =>
      this.prisma.crossPromotionPlan.findFirst({
        where: { id, workspaceId },
        select: { id: true, title: true },
      });
    const plan =
      (await saved()) ??
      (await this.plans
        .create(userId, dto, id)
        .catch(async (error: unknown) => {
          // A concurrent copy of this request saved the plan first.
          const raced = error instanceof ConflictException && (await saved());
          if (raced) return raced;
          throw error;
        }));
    return this.jobs.admit({
      ...request,
      subject: { type: SUBJECT, id: plan.id, title: plan.title },
      total: steps.length,
      phase: 'VALIDATING',
      deadlineAt: this.earliest(steps),
    });
  }

  /** Starts the job for a saved draft whose posts are not all scheduled. */
  async resume(
    userId: string,
    id: string,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: KIND,
      idempotencyKey,
      fingerprint: { planId: id },
      subject: { type: SUBJECT, id },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const state = await this.store
      .schedulingState(workspaceId, id)
      .catch((error: unknown) => {
        if (!(error instanceof NotFoundException)) throw error;
        throw notFound(
          'CROSS_PROMOTION_PLAN_NOT_FOUND',
          'Cross-promotion plan not found',
        );
      });
    if (state.status !== 'DRAFT') {
      throw badRequest(
        'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
        'Only an incomplete promotion can resume',
      );
    }
    const steps = crossPromotionScheduleSteps(state.dto);
    return this.jobs.admit({
      ...request,
      subject: { ...request.subject, title: state.dto.title },
      total: steps.length,
      phase: 'VALIDATING',
      deadlineAt: this.earliest(steps),
    });
  }

  /** The steps of a new plan; a time that has passed is an error of the form. */
  private futureSteps(dto: CreateCrossPromotionPlanDto) {
    const steps = crossPromotionScheduleSteps(dto);
    if (steps.some((step) => Date.parse(step.scheduledAt) <= Date.now())) {
      throw badRequest(
        'TELEGRAM_POST_SCHEDULE_IN_PAST',
        'Schedule date must be in the future',
      );
    }
    return steps;
  }

  private earliest(steps: { scheduledAt: string }[]) {
    const times = steps.map((step) => Date.parse(step.scheduledAt));
    return times.length ? new Date(Math.min(...times)) : null;
  }
}
