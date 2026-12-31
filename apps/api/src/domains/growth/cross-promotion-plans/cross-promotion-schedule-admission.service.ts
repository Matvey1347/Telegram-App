import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { badRequest } from '../../../common/http/structured-http-error';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { stableJson } from '../../operations/workspace-jobs/workspace-job-fingerprint';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { isDebtOnlySchedule } from './cross-promotion-debt-only';
import { prepareDeferredDraft } from './cross-promotion-deferred-draft';
import {
  onlyPublication,
  withImmediatePublisherTimes,
} from './cross-promotion-placement-input';
import {
  preparePublicationUpdate,
  storedPublications,
} from './cross-promotion-publication-update';
import { crossPromotionScheduleSteps } from './cross-promotion-schedule-job';
import {
  pendingPlacementRows,
  validatePendingPlacements,
} from './cross-promotion-pending-placement';
import type {
  CreateCrossPromotionPlanDto,
  ScheduleCrossPromotionPlanDto,
} from './dto';

const KIND = 'cross_promotion.schedule';
const RESCHEDULE_KIND = 'cross_promotion.reschedule';
const PUBLISH_NOW_KIND = 'cross_promotion.reschedule_publish_now';
const SUBJECT = 'CROSS_PROMOTION_PLAN';

/**
 * Accepts the scheduling of a cross-promotion plan as a job: a fast request
 * that saves a new plan or takes a saved draft, creates the job and answers
 * before any post exists. The posts are made by `CrossPromotionScheduleJob`.
 */
@Injectable()
export class CrossPromotionScheduleAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly plans: CrossPromotionPlansService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  /** Saves a new plan and starts the job that creates its posts. */
  async createAndSchedule(
    userId: string,
    dto: ScheduleCrossPromotionPlanDto,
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
    const steps = crossPromotionScheduleSteps(dto);
    // The plan and the job are two writes. The plan's id comes from the
    // request, so a repeat after a stop between them finds its own plan
    // instead of being refused as a duplicate of it.
    const id = `cps${createHash('sha256')
      .update(stableJson([workspaceId, userId, idempotencyKey, fingerprint]))
      .digest('hex')
      .slice(0, 22)}`;
    const saved = () =>
      this.prisma.crossPromotionPlan.findFirst({
        where: { id, workspaceId },
        select: { id: true, title: true, status: true },
      });
    let plan = await saved();
    if (plan && plan.status !== 'DRAFT') {
      // Its job is past the retention period and the plan has moved on.
      throw badRequest(
        'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
        'This promotion has already been scheduled',
      );
    }
    if (!plan) {
      // Only a new plan is refused for a time that has passed. A plan saved
      // by an earlier copy of this request still gets its job: the job
      // reports a passed step itself and schedules the others.
      this.assertFuture(steps);
      if (isDebtOnlySchedule(dto)) {
        this.assertFuture([
          { scheduledAt: dto.scheduledAt },
          ...(dto.pendingPlacements ?? [])
            .filter((item) => item.side === 'MINE')
            .flatMap((item) => item.placements),
        ]);
      }
      plan = await this.plans
        .create(userId, dto, id)
        .catch(async (error: unknown) => {
          // A concurrent copy of this request saved the plan first.
          const raced = error instanceof ConflictException && (await saved());
          if (raced) return raced;
          throw error;
        });
    }
    return this.jobs.admit({
      ...request,
      subject: { type: SUBJECT, id: plan.id, title: plan.title },
      total: steps.length,
      phase: 'VALIDATING',
      deadlineAt: this.nearest(steps),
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
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    try {
      // Refused as the stream it replaces refuses: a plan that is not a draft,
      // or one with a post that failed in Telegram and waits for a check.
      const { dto } = await this.plans.resumeSchedulingContext(userId, id);
      const steps = crossPromotionScheduleSteps(dto);
      const deferred =
        !steps.length &&
        (await this.prisma.crossPromotionPlan.findFirst({
          where: {
            id,
            workspaceId,
            status: 'DRAFT',
            deferredOwnOnly: true,
            pendingPlacements: {
              some: {
                workspaceId,
                side: 'MINE',
                resolvedAt: null,
                dismissedAt: null,
              },
            },
          },
          select: { id: true },
        }));
      if (!steps.length && !deferred) {
        throw badRequest(
          'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
          'This promotion has no posts to schedule',
        );
      }
      const resumeClaimToken = randomUUID();
      return await this.jobs.admit({
        ...request,
        payload: { resumeClaimToken },
        subject: { type: SUBJECT, id, title: dto.title },
        total: steps.length,
        phase: 'VALIDATING',
        deadlineAt: this.nearest(steps),
        prepare: async (db) => {
          const { count } = await (
            db as Prisma.TransactionClient
          ).crossPromotionPlan.updateMany({
            where: { id, workspaceId, status: 'DRAFT' },
            data: { claimToken: resumeClaimToken, claimType: null },
          });
          if (!count)
            throw badRequest(
              'CROSS_PROMOTION_PLAN_NOT_SCHEDULABLE',
              'Only an incomplete promotion can resume',
            );
        },
      });
    } catch (error) {
      const raced = await this.jobs.findReplay(request);
      if (raced) return raced;
      throw error;
    }
  }

  /**
   * Takes a saved plan for rescheduling with the new intent and starts the
   * job that removes its old posts and creates the new ones. The old
   * placements stay linked until the job confirms their removal.
   */
  async reschedule(
    userId: string,
    id: string,
    dto: ScheduleCrossPromotionPlanDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    if (isDebtOnlySchedule(dto))
      return this.startDeferredDraft(userId, id, dto, idempotencyKey);
    return this.replace(RESCHEDULE_KIND, userId, id, dto, idempotencyKey);
  }

  private async startDeferredDraft(
    userId: string,
    id: string,
    dto: ScheduleCrossPromotionPlanDto,
    idempotencyKey: string | undefined,
  ) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: KIND,
      idempotencyKey,
      fingerprint: {
        planId: id,
        dto: JSON.parse(JSON.stringify(dto)) as unknown,
      },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    this.assertFuture([
      { scheduledAt: dto.scheduledAt },
      ...(dto.pendingPlacements ?? [])
        .filter((item) => item.side === 'MINE')
        .flatMap((item) => item.placements),
    ]);
    const resumeClaimToken = randomUUID();
    try {
      await this.jobs.assertSubjectIdle(userId, { type: SUBJECT, id });
      return await this.jobs.admit({
        ...request,
        subject: { type: SUBJECT, id, title: dto.title },
        payload: { resumeClaimToken },
        total: 0,
        phase: 'VALIDATING',
        prepare: (db) =>
          prepareDeferredDraft(
            db as Prisma.TransactionClient,
            workspaceId,
            id,
            dto,
            resumeClaimToken,
          ),
      });
    } catch (error) {
      const raced = await this.jobs.findReplay(request);
      if (raced) return raced;
      throw error;
    }
  }

  /**
   * As `reschedule`, but every post goes out at once: the job removes the old
   * posts, then publishes the new ones. The times of the request are replaced
   * by the moment of admission, so none is "in the past" and the saved intent
   * says what is being published.
   */
  async publishNow(
    userId: string,
    id: string,
    dto: CreateCrossPromotionPlanDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    return this.replace(PUBLISH_NOW_KIND, userId, id, dto, idempotencyKey);
  }

  /**
   * Starts the job that edits partner posts in place in every channel. The
   * new content lives in the job until the channels have it.
   */
  async updatePublication(
    userId: string,
    id: string,
    publicationIds: string[],
    requested: CreateCrossPromotionPlanDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const dto = JSON.parse(
      JSON.stringify(requested),
    ) as CreateCrossPromotionPlanDto;
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: 'cross_promotion.update_publication',
      idempotencyKey,
      fingerprint: { planId: id, publicationIds, dto },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    if (!publicationIds.length) {
      throw new BadRequestException('Partner post not found');
    }
    const stored = await storedPublications(this.prisma, workspaceId, id);
    const base: Record<string, string> = {};
    const keys = new Set<string>();
    for (const publicationId of publicationIds) {
      const { placements } = await preparePublicationUpdate(
        {
          placements: () => this.plans.placementsForReschedule(userId, id),
          schedule: () =>
            this.plans.publicationScheduleForUpdate(userId, id, publicationId),
          posts: () =>
            this.plans.managedPostsForPublicationUpdate(
              userId,
              id,
              publicationId,
            ),
        },
        dto,
        publicationId,
      );
      base[publicationId] = stableJson(
        stored.find((item) => item.id === publicationId),
      );
      for (const placement of placements) {
        keys.add(`${publicationId}:${placement.telegramChannelId}`);
      }
    }
    return this.jobs.admit({
      ...request,
      subject: { type: SUBJECT, id, title: dto.title },
      payload: {
        publicationIds,
        dto,
        base,
      } as unknown as Prisma.InputJsonValue,
      total: keys.size,
      phase: 'VALIDATING',
      deadlineAt: this.nearest(
        crossPromotionScheduleSteps(dto).filter((step) => keys.has(step.key)),
      ),
    });
  }

  /**
   * Starts the job that removes one partner post from its channels and
   * publishes the new copy there at once. The other partner posts stay.
   */
  async publishPublicationNow(
    userId: string,
    id: string,
    publicationId: string,
    requested: CreateCrossPromotionPlanDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const plain = JSON.parse(
      JSON.stringify(requested),
    ) as CreateCrossPromotionPlanDto;
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: 'cross_promotion.publish_publication_now',
      idempotencyKey,
      fingerprint: { planId: id, publicationId, dto: plain },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const dto = onlyPublication(
      withImmediatePublisherTimes(plain, new Date().toISOString()),
      publicationId,
    );
    const stored = (
      await storedPublications(this.prisma, workspaceId, id)
    ).find((item) => item.id === publicationId);
    const previous = (
      await this.plans.placementsForReschedule(userId, id)
    ).filter((item) => item.publicationId === publicationId);
    const steps = dto ? crossPromotionScheduleSteps(dto) : [];
    if (!dto || !steps.length || !stored || !previous.length) {
      throw new BadRequestException('Partner post not found');
    }
    // Before the job: a refusal leaves the plan and the old posts as they are.
    await this.plans.assertReplaceable(
      userId,
      previous.map((item) => item.managedPostId),
      steps.map((step) => ({
        telegramChannelId: step.channelId,
        post: step.payload,
      })),
    );
    return this.jobs.admit({
      ...request,
      subject: { type: SUBJECT, id, title: dto.title },
      payload: {
        publicationId,
        // A repeated form must not carry `undefined` into the stored payload.
        dto: JSON.parse(JSON.stringify(dto)) as unknown,
        base: { [publicationId]: stableJson(stored) },
        previousPostIds: previous.map((item) => item.managedPostId),
      } as unknown as Prisma.InputJsonValue,
      total: steps.length,
      phase: 'VALIDATING',
    });
  }

  private async replace(
    kind: typeof RESCHEDULE_KIND | typeof PUBLISH_NOW_KIND,
    userId: string,
    id: string,
    requested: ScheduleCrossPromotionPlanDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const now = kind === PUBLISH_NOW_KIND;
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const request = {
      workspaceId,
      actorUserId: userId,
      kind,
      idempotencyKey,
      // The request itself: the moment of admission is not part of it.
      fingerprint: JSON.parse(
        JSON.stringify({ planId: id, dto: requested }),
      ) as unknown,
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const dto = now
      ? withImmediatePublisherTimes(requested, new Date().toISOString())
      : requested;
    const steps = crossPromotionScheduleSteps(dto);
    // A past placement is never recreated: the metadata flow edits it.
    if (!now) this.assertFuture(steps);
    const subject = { type: SUBJECT, id } as const;
    const rescheduleClaimToken = randomUUID();
    // The plan is taken in the transaction that creates the job: a refused
    // job leaves the plan as it was, and a stop between the two cannot leave
    // a plan without a job. Every refusal below may come from a concurrent
    // copy of this request that already started the job: answer with it.
    try {
      await this.jobs.assertSubjectIdle(userId, subject);
      await this.plans.validateForScheduling(userId, dto);
      await validatePendingPlacements(this.prisma, workspaceId, requested);
      return await this.jobs.admit({
        ...request,
        subject: { ...subject, title: dto.title },
        payload: { rescheduleClaimToken },
        total: steps.length,
        phase: 'VALIDATING',
        deadlineAt: this.nearest(steps),
        prepare: async (db) => {
          await this.plans.claimRescheduling(
            userId,
            id,
            dto,
            db as Prisma.TransactionClient,
            rescheduleClaimToken,
          );
          // Added to the open ones; the same form saved again adds nothing.
          if (requested.pendingPlacements?.length)
            await (
              db as Prisma.TransactionClient
            ).crossPromotionPendingPlacement.createMany({
              data: pendingPlacementRows(
                workspaceId,
                requested.pendingPlacements,
              ).map((row) => ({ ...row, planId: id })),
              skipDuplicates: true,
            });
        },
      });
    } catch (error) {
      // A concurrent copy of this request took the plan first.
      const raced = await this.jobs.findReplay(request);
      if (raced) return raced;
      throw error;
    }
  }

  private assertFuture(steps: { scheduledAt: string }[]) {
    if (steps.some((step) => Date.parse(step.scheduledAt) <= Date.now())) {
      throw badRequest(
        'TELEGRAM_POST_SCHEDULE_IN_PAST',
        'Schedule date must be in the future',
      );
    }
  }

  /**
   * The nearest publication still ahead. A deadline in the past would put the
   * job before every other one and forbid its automatic retries.
   */
  private nearest(steps: { scheduledAt: string }[]) {
    const now = Date.now();
    const ahead = steps
      .map((step) => Date.parse(step.scheduledAt))
      .filter((time) => time > now);
    return ahead.length ? new Date(Math.min(...ahead)) : null;
  }
}
