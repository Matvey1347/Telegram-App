import { readAutopilotRunCosts } from './telegram-ai-posting-autopilot-costs';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MAX_TELEGRAM_AI_POSTING_BATCH_SIZE } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  telegramAiPostingGenerationErrorCode,
  telegramAiPostingGenerationFailures,
  type TelegramAiPostingRunOperation,
} from './telegram-ai-posting-generation-outcome';
import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';
import { TelegramAiPostingTestRunService } from './telegram-ai-posting-test-run.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';
import { classifyAutopilotError } from './telegram-ai-posting-autopilot-error';
import {
  effectiveAutopilotCoverageDays,
  AUTOPILOT_LEASE_MS,
  AUTOPILOT_REFILL_DAYS,
  autopilotRestartThreshold,
  readAutopilotStockTarget,
  usesAutopilotBotApi,
  usesAutopilotStockOnly,
  autopilotReadyDraftWhere,
  readAutopilotBatchRequest,
  autopilotContentSlots,
  automaticPostingAiAvailable,
  readAutopilotCadence,
} from './telegram-ai-posting-autopilot-policy';
import { autopilotRefillDay, hasUnsettledAutopilotCharge } from './telegram-ai-posting-autopilot-refill-day';
import { markTelegramAiPostingRunForReview } from './telegram-ai-posting-review-queue';
import { telegramAiPostingPostcardProfile } from './telegram-channel-postcard-profile';
import {
  matchAutopilotPostcardSlots,
  postcardRecoveryPlan,
  postcardSlotDaypart,
} from './telegram-ai-posting-postcard-slots';

const DAY_MS = 86_400_000;
const MAX_SCHEDULE_PER_RUN = 40;
/** A batch or stock deficit of N may spend up to this many generation attempts to end with N saved drafts. */
const BATCH_ATTEMPT_FACTOR = 2;
/** Failures after which another paid call could overspend or repeat work with an unknown outcome. */
const PURCHASE_STOPPERS = new Set(['AI_BUDGET_OR_QUOTA', 'AI_API_UNAVAILABLE', 'AI_SETTLEMENT_UNCERTAIN']);
const hasUnknownAiOutcome = (operations: { status: string }[] = []) =>
  operations.some(({ status }) => status === 'UNKNOWN');
/** A malformed plan buys no drafts. It may be replaced only when the ledger shows every charge of the batch settled. */
const isSettledPlanRejection = (error: unknown, code: string) => {
  if (code !== 'AI_POSTING_PLAN_INVALID') return false;
  const { postingOperations: operations = [] } = error as { postingOperations?: TelegramAiPostingRunOperation[] };
  return operations.length > 0 &&
    operations.every(({ status, actualCost }) => status === 'SUCCEEDED' && actualCost !== null);
};

@Injectable()
export class TelegramAiPostingAutopilotChannelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly generator: TelegramAiPostingGeneratorService,
    private readonly testRuns: TelegramAiPostingTestRunService,
    private readonly schedule: TelegramPublicationSchedulesService,
    private readonly publication: TelegramManagedPostPublicationService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  async run(
    workspaceId: string,
    telegramChannelId: string,
    runId: string,
    leaseOwner: string,
  ) {
    const now = new Date();
    const scope = { workspaceId, telegramChannelId };
    const leaseWhere = {
      ...scope,
      autopilotEnabled: true,
      autopilotLeaseOwner: leaseOwner,
    };
    const lease = (includeConfiguration = false) =>
      this.prisma.telegramAiPostingSettings.findFirst({
        where: {
          ...leaseWhere,
          autopilotLeaseExpiresAt: { gt: new Date() },
          telegramChannel: { isActive: true },
        },
        select: {
          id: true,
          mode: true,
          draftExpirationDays: true,
          autopilotLastSummary: true,
          autopilotLeaseExpiresAt: true,
          configuration: includeConfiguration,
        },
      });
    const settings = await lease(true);
    let reviewDrafts: Parameters<typeof readAutopilotRunCosts>[4];
    const summary = {
      status: 'STOPPED',
      generated: 0,
      scheduled: 0,
      readyDrafts: 0,
      scheduledInWindow: 0,
      scheduledThrough: null as string | null,
      refillThrough: null as string | null,
      /** An interrupted top-up resumes on the next run even above the restart threshold. */
      topUpPending: false,
      /** Kyiv date of the last completed daily refill; later runs of that day only schedule. */
      stockRefilledOn: null as string | null,
      timezone: 'Europe/Warsaw',
      coverageDays: 0,
      targetCoverageDays: AUTOPILOT_REFILL_DAYS,
      criticalDraftThreshold: 0,
      scheduleMode: 'NO_SCHEDULE',
      nextCheckHours: 24,
      errors: [] as string[],
      errorCount: 0,
      reportPostIds: [] as string[],
      costs: {} as Record<string, string>,
      unknownCosts: 0,
      spheres: [] as string[],
      rubrics: [] as string[],
      channelTitle: '',
    };
    if (!settings) return summary;
    const previous = settings.autopilotLastSummary;
    if (previous && typeof previous === 'object' && !Array.isArray(previous) &&
        typeof previous.stockRefilledOn === 'string')
      summary.stockRefilledOn = previous.stockRefilledOn;
    const refillDay = autopilotRefillDay(now);
    const refilledToday = summary.stockRefilledOn !== null && summary.stockRefilledOn >= refillDay;
    const [actor, cadence, channel] = await Promise.all([
      this.prisma.workspaceMember.findFirst({
        where: {
          workspaceId,
          OR: [{ role: 'owner' }, { roleDefinition: { systemKey: 'OWNER' } }],
        },
        orderBy: { id: 'asc' },
        select: { userId: true },
      }),
      readAutopilotCadence(this.prisma, scope),
      this.prisma.telegramChannel.findFirst({
        where: { id: telegramChannelId, workspaceId, isActive: true },
        select: { title: true },
      }),
    ]);
    summary.channelTitle = channel?.title ?? '';
    const autopilotScheduleViaBot = usesAutopilotBotApi(settings.configuration);
    const stockOnly = usesAutopilotStockOnly(settings.configuration);
    if (!actor) throw new Error('AI_POSTING_WORKSPACE_MEMBER_REQUIRED');
    if (!cadence.weeklySlotsMax) {
      summary.status = 'FAILED';
      summary.errors.push('PUBLICATION_PLAN_REQUIRED');
      summary.errorCount = 1;
      return summary;
    }
    const targetReadyDrafts = readAutopilotStockTarget(settings.configuration);
    const coverageDays = effectiveAutopilotCoverageDays(settings.configuration);
    summary.targetCoverageDays = coverageDays;
    const userId = actor.userId;
    await this.authorization.require(userId, 'posts.manage');
    await this.authorization.require(userId, 'operations.executeAi');
    const reviewOnly = settings.mode === 'REVIEW';
    const postcardAutopilot = !reviewOnly && Boolean(telegramAiPostingPostcardProfile(channel?.title));
    const draftWhere = autopilotReadyDraftWhere(
      scope,
      new Date(+now - settings.draftExpirationDays * DAY_MS),
    );
    const pendingThrough =
      previous &&
      typeof previous === 'object' &&
      !Array.isArray(previous) &&
      typeof previous.refillThrough === 'string'
        ? Date.parse(previous.refillThrough)
        : 0;
    const threshold = +now + AUTOPILOT_REFILL_DAYS * DAY_MS;
    const horizon = +now + coverageDays * DAY_MS;
    const through =
      pendingThrough >= threshold && pendingThrough <= horizon
        ? pendingThrough
        : horizon;
    const occurrences = await this.schedule.occurrencesByChannels(userId, {
      channelIds: telegramChannelId,
      from: now.toISOString(),
      to: new Date(through).toISOString(),
    });
    const content = autopilotContentSlots(occurrences[telegramChannelId] ?? [])
      .filter(({ scheduledAt }) => !postcardAutopilot || postcardSlotDaypart(scheduledAt));
    const occupied = new Set(
      content
        .filter((slot) => slot.state === 'OCCUPIED')
        .map((slot) => slot.scheduledAt),
    );
    const available = content.filter((slot) => slot.state === 'AVAILABLE');
    summary.timezone = content[0]?.timezone ?? summary.timezone;
    const holes = available.some(
      (slot) => Date.parse(slot.scheduledAt) < threshold,
    );
    const vacancies =
      (holes || through === pendingThrough) && !reviewOnly ? available : [];
    const readyBefore = await this.prisma.telegramManagedPost.count({
      where: draftWhere,
    });
    summary.criticalDraftThreshold = Math.ceil(
      cadence.plannedPerDay * AUTOPILOT_REFILL_DAYS,
    );

    let stopped = false;
    /** The outcome of a failed schedule request may be unknown, so nothing else is bought or placed after it. */
    let schedulingFailed = false;
    let additionalFailures = 0;
    const used = new Set<string>();
    const freshIds: string[] = [];
    const slots = vacancies.slice(0, MAX_SCHEDULE_PER_RUN);
    const attemptedSlots = new Set<string>();
    const fill = async (availableSlots: typeof slots, freshIds: string[] = []) => {
      const limit = availableSlots.length;
      if (limit <= 0 || schedulingFailed) return;
      await this.stage(runId, 'SCHEDULE_DRAFTS', { vacantSlots: limit });
      const stockAssignments = async () => {
        const fresh = freshIds.filter((id) => !used.has(id)).slice(0, limit);
        const existing = fresh.length < limit
          ? await this.prisma.telegramManagedPost.findMany({
              where: { ...draftWhere, id: { notIn: [...used, ...fresh] } },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              select: { id: true },
              take: limit - fresh.length,
            })
          : [];
        return [...fresh, ...existing.map(({ id }) => id)].map((draft, index) => ({
          draft, slot: availableSlots[index],
        }));
      };
      const assignments = postcardAutopilot
        ? await matchAutopilotPostcardSlots(this.prisma, draftWhere, availableSlots, used)
        : await stockAssignments();
      for (const { draft, slot } of assignments) {
        if (!(await lease())) {
          stopped = true;
          break;
        }
        attemptedSlots.add(slot.scheduledAt);
        used.add(draft);
        try {
          const scheduled = await this.publication.scheduleManagedPost(
            userId,
            telegramChannelId,
            draft,
            {
              scheduledAt: slot.scheduledAt,
              publicationSlotId: slot.slotId,
              longTextMode: 'CAPTION_THEN_TEXT',
            },
            undefined,
            autopilotScheduleViaBot,
          );
          occupied.add(slot.scheduledAt);
          summary.scheduleMode =
            summary.scheduleMode === 'NO_SCHEDULE' ||
            summary.scheduleMode === scheduled.scheduleMode
              ? (scheduled.scheduleMode ?? 'NO_SCHEDULE')
              : 'MIXED';
          summary.scheduled++;
        } catch (error) {
          summary.errors.push(classifyAutopilotError(error));
          schedulingFailed = true;
          break;
        }
      }
    };
    const openSlots = () => slots.filter(({ scheduledAt }) => !attemptedSlots.has(scheduledAt));
    // Any ready draft fits an ordinary open slot, so those slots are part of the deficit. A postcard
    // must match the daypart: its gaps have targeted recovery and count once a draft is placed.
    const stockDeficit = () => targetReadyDrafts - readyBefore + summary.scheduled - freshIds.length +
      (postcardAutopilot ? 0 : openSlots().length);

    if (postcardAutopilot) await fill(slots);
    const postcardGaps = postcardAutopilot ? openSlots() : [];
    const scheduledBeforeRecovery = summary.scheduled;
    const batchRequest = reviewOnly || stockOnly ? 0 : readAutopilotBatchRequest(previous);
    const refillDue = !stockOnly && batchRequest === 0 && !refilledToday;
    const recoveryPlan = !refillDue
      ? [] : postcardRecoveryPlan(settings.configuration, postcardGaps);
    const resumeTopUp =
      !!previous &&
      typeof previous === 'object' &&
      !Array.isArray(previous) &&
      previous.topUpPending === true;
    // Drafts awaiting review do not enter the stock until a person approves them, so REVIEW keeps the restart threshold.
    const needsStockRefill = refillDue && stockDeficit() > 0 &&
      (!reviewOnly || resumeTopUp || readyBefore < autopilotRestartThreshold(targetReadyDrafts));
    const needsRefill = batchRequest > 0 || recoveryPlan.length > 0 || needsStockRefill;
    /** Spends the batch request once, under the live lease, before any paid call: a failed or stopped run never repeats it. */
    const consumeBatchRequest = async () => {
      const { batchRequest: _spent, ...rest } = previous as Record<string, unknown>;
      const consumed = await this.prisma.telegramAiPostingSettings.updateMany({
        where: { ...leaseWhere, autopilotLeaseExpiresAt: { gt: new Date() } },
        data: { autopilotLastSummary: rest as Prisma.InputJsonObject },
      });
      if (!consumed.count) stopped = true;
      return consumed.count > 0;
    };
    // An owner batch is a separate explicit request; the daily refill waits until prior charges are reconciled.
    if (needsRefill && batchRequest === 0 && await hasUnsettledAutopilotCharge(this.prisma, scope))
      summary.errors.push('AI_SETTLEMENT_UNCERTAIN');
    const canGenerate = needsRefill && !stopped && !summary.errors.length &&
      await lease() &&
      await automaticPostingAiAvailable(this.prisma, workspaceId);
    // Keep capacity for fresh posts without waiting on AI to secure all slots.
    const freshSlotTarget = !postcardAutopilot && canGenerate && slots.length > 1
      ? Math.min(Math.floor(slots.length / 2), MAX_TELEGRAM_AI_POSTING_BATCH_SIZE)
      : 0;
    const reservedSlots = new Set(Array.from({ length: freshSlotTarget }, (_, index) =>
      slots[Math.floor((index + 0.5) * slots.length / freshSlotTarget)].scheduledAt));
    if (!postcardAutopilot) await fill(slots.filter(({ scheduledAt }) => !reservedSlots.has(scheduledAt)));
    const recoveryAttempts = recoveryPlan.reduce((total, target) => total + target.count, 0);
    const requested = batchRequest > 0
      ? batchRequest * BATCH_ATTEMPT_FACTOR
      : recoveryAttempts + (needsStockRefill ? Math.max(0, stockDeficit()) : 0);
    const amount = reviewOnly ? Math.min(MAX_TELEGRAM_AI_POSTING_BATCH_SIZE, requested) : requested;
    let rejectedPlans = 0;
    /** Buys one batch under the live lease and saves its ready drafts. Returns false when the run must not buy more. */
    const generateBatch = async (count: number, rubricIds?: string[]) => {
      const current = await lease(true);
      if (!current || usesAutopilotStockOnly(current.configuration)) {
        stopped = true;
        return false;
      }
      if (current.autopilotLeaseExpiresAt &&
          +current.autopilotLeaseExpiresAt - Date.now() < AUTOPILOT_LEASE_MS / 2) {
        const refreshedAt = new Date();
        const renewed = await this.prisma.telegramAiPostingSettings.updateMany({
          where: { ...leaseWhere, autopilotLeaseExpiresAt: { gt: refreshedAt } },
          data: { autopilotLeaseExpiresAt: new Date(+refreshedAt + AUTOPILOT_LEASE_MS) },
        });
        if (!renewed.count) {
          stopped = true;
          return false;
        }
      }
      const savedBefore = freshIds.length;
      let generated: Awaited<ReturnType<TelegramAiPostingGeneratorService['generate']>>;
      try {
        generated = await this.generator.generate(
          userId, telegramChannelId, count, 'AUTOMATIC', { runId, leaseOwner },
          undefined, undefined, undefined, undefined, rubricIds,
        );
      } catch (error) {
        const code = telegramAiPostingGenerationErrorCode(error);
        if (batchRequest > 0 || reviewOnly || (code !== 'AI_POSTING_NO_DRAFTS_CREATED' &&
            code !== 'AI_POSTING_TOPIC_REPETITION' && !isSettledPlanRejection(error, code))) throw error;
        if (code === 'AI_POSTING_PLAN_INVALID') rejectedPlans++;
        // Every draft was rejected; the caller decides whether attempts remain.
        const failures = telegramAiPostingGenerationFailures(error)
          .map(({ code }) => classifyAutopilotError(new Error(code)));
        if (hasUnknownAiOutcome((error as { postingOperations?: { status: string }[] }).postingOperations))
          failures.push('AI_SETTLEMENT_UNCERTAIN');
        summary.errors.push(...failures);
        return !failures.some((failure) => PURCHASE_STOPPERS.has(failure));
      }
      const failures = generated.failures.map(({ code }) => classifyAutopilotError(new Error(code)));
      if (batchRequest === 0 && (generated.unknownImageCost || hasUnknownAiOutcome(generated.operations)))
        failures.push('AI_SETTLEMENT_UNCERTAIN');
      summary.errors.push(...failures);
      if (reviewOnly) reviewDrafts = {
        testRunId: generated.runId,
        indices: generated.generated.flatMap((item) =>
          item.mediaReadiness === 'READY' && item.imageUrl ? [item.publicationIndex] : []),
      };
      let version = generated.version;
      for (const [index, item] of generated.generated.entries()) {
        if (reviewOnly || item.mediaReadiness !== 'READY' || !item.imageUrl)
          continue;
        if (!(await lease())) {
          stopped = true;
          break;
        }
        const approved = await this.testRuns.reviewPublication(
          userId,
          telegramChannelId,
          generated.runId,
          index,
          version,
          'approve',
        );
        version = approved.version;
        const saved = await this.testRuns.reviewPublication(
          userId,
          telegramChannelId,
          generated.runId,
          index,
          version,
          'save',
        );
        version = saved.version;
        const savedPostId = saved.publications?.[index]?.savedPostId;
        if (!savedPostId) throw new Error('AI_POSTING_DRAFT_SAVE_UNCONFIRMED');
        freshIds.push(savedPostId);
        summary.generated++;
        if (item.editorialMetadata?.sphere?.name)
          summary.spheres.push(item.editorialMetadata.sphere.name);
        if (item.editorialMetadata?.rubric?.name)
          summary.rubrics.push(item.editorialMetadata.rubric.name);
      }
      if (reviewOnly)
        await markTelegramAiPostingRunForReview(this.prisma, workspaceId, generated.runId);
      if (stopped || reviewOnly) return false;
      return batchRequest > 0
        ? !failures.includes('AI_BUDGET_OR_QUOTA') && freshIds.length > savedBefore
        : !failures.some((failure) => PURCHASE_STOPPERS.has(failure));
    };
    /** Places saved drafts into the open slots, fresh ones into the reserved slots first. */
    const fillOpenSlots = async () => {
      const remaining = openSlots();
      const freshSlots = remaining.filter((slot) => reservedSlots.has(slot.scheduledAt)).slice(0, freshIds.length);
      await fill([...freshSlots, ...remaining.filter((slot) => !freshSlots.includes(slot))], freshIds);
    };
    const generateRefill = async () => {
      for (const { count, rubricIds } of recoveryPlan)
        if (!(await generateBatch(count, rubricIds))) return;
      // Secure the targeted calendar gaps before paying for the general reserve.
      if (recoveryPlan.length) await fillOpenSlots();
      const missing = () => batchRequest > 0
        ? batchRequest - freshIds.length
        : reviewOnly ? amount : stockDeficit();
      const attemptLimit = batchRequest > 0
        ? amount
        : BATCH_ATTEMPT_FACTOR * (Math.max(0, missing()) + (postcardAutopilot ? openSlots().length : 0));
      let attempted = 0;
      let attemptsWithoutDraft = 0;
      while (!stopped && !schedulingFailed && attempted < attemptLimit) {
        if (missing() <= 0) {
          // General postcards may match a leftover gap; replace the ones that leave the stock.
          const scheduledBefore = summary.scheduled;
          if (postcardAutopilot && batchRequest === 0) await fillOpenSlots();
          if (summary.scheduled === scheduledBefore) return;
          continue;
        }
        const count = Math.min(MAX_TELEGRAM_AI_POSTING_BATCH_SIZE, attemptLimit - attempted, missing());
        const savedBefore = freshIds.length;
        const rejectedBefore = rejectedPlans;
        attempted += count;
        if (!(await generateBatch(count))) return;
        // The first malformed plan of a run is replaced: it still spends attempts, but drafted nothing to judge progress by.
        if (rejectedBefore === 0 && rejectedPlans === 1) continue;
        attemptsWithoutDraft = freshIds.length > savedBefore ? 0 : attemptsWithoutDraft + count;
        if (attemptsWithoutDraft >= MAX_TELEGRAM_AI_POSTING_BATCH_SIZE) return;
      }
    };
    if (amount && !summary.errors.length && !stopped && (await lease()) &&
        (batchRequest === 0 || !canGenerate || (await consumeBatchRequest()))) {
      if (!canGenerate) {
        summary.errors.push('AI_AUTOMATIC_DISABLED');
      } else {
        try {
          await this.stage(runId, 'GENERATE_DRAFTS', {
            requested: amount,
            stockTarget: targetReadyDrafts,
          });
          await generateRefill();
        } catch (error) {
          summary.errors.push(classifyAutopilotError(error));
          // A wholly failed batch throws with its per-item failures in the response.
          additionalFailures = Math.max(0, telegramAiPostingGenerationFailures(error).length - 1);
        }
        if (!stopped) await fillOpenSlots();
      }
    }
    summary.readyDrafts = await this.prisma.telegramManagedPost.count({
      where: draftWhere,
    });
    summary.scheduledInWindow = occupied.size;
    summary.scheduledThrough = [...occupied].sort().at(-1) ?? null;
    const firstGap = content.find((slot) => !occupied.has(slot.scheduledAt));
    summary.coverageDays = firstGap
      ? Math.max(
          0,
          Math.floor((Date.parse(firstGap.scheduledAt) - +now) / DAY_MS),
        )
      : coverageDays;
    if (vacancies.some((slot) => !occupied.has(slot.scheduledAt)))
      summary.refillThrough = new Date(through).toISOString();
    const errorCount = summary.errors.length + additionalFailures;
    summary.errors = [...new Set(summary.errors)];
    // The final count decides: drafts withdrawn or edited during the run are not in the tracked deficit.
    const finalDeficit = targetReadyDrafts - summary.readyDrafts + (postcardAutopilot ? 0 : openSlots().length);
    const refillCompleted = refillDue && !stopped && !schedulingFailed &&
      (reviewOnly ? !summary.errors.length : finalDeficit <= 0 &&
        (!postcardAutopilot || !postcardRecoveryPlan(settings.configuration, openSlots()).length));
    if (refillCompleted) summary.stockRefilledOn = refillDay;
    const refillPending = refillDue && !refillCompleted;
    summary.topUpPending = refillPending &&
      summary.readyDrafts < targetReadyDrafts;
    summary.status = stopped
      ? 'STOPPED'
      : summary.errors.length
        ? 'PARTIAL'
        : summary.coverageDays < AUTOPILOT_REFILL_DAYS
          ? 'CRITICAL_COVERAGE'
          : 'COMPLETED';
    const stalledPostcardRecovery = postcardGaps.length > 0 && batchRequest === 0 &&
      summary.scheduled === scheduledBeforeRecovery;
    // An unfillable daypart waits a day, but an interrupted stock refill keeps its shorter retry.
    summary.nextCheckHours = stalledPostcardRecovery && !summary.topUpPending
      ? 24
      : summary.errors.length || refillPending
      ? 6
      : !reviewOnly &&
          ((batchRequest > 0 && !refilledToday) || summary.refillThrough !== null)
        ? 2
        : 24;
    summary.spheres = [...new Set(summary.spheres)];
    summary.rubrics = [...new Set(summary.rubrics)];
    return {
      ...summary,
      errorCount,
      reportPostIds: freshIds,
      ...await readAutopilotRunCosts(this.prisma, workspaceId, telegramChannelId, runId, reviewDrafts),
    };
  }

  private async stage(
    runId: string,
    currentStage: string,
    metadata: Prisma.InputJsonObject,
  ) {
    await this.prisma.telegramAiPostingAutopilotRun.update({
      where: { id: runId },
      data: { currentStage },
    });
    await this.prisma.telegramAiPostingAutopilotStage.create({
      data: {
        runId,
        stage: currentStage,
        status: 'STARTED',
        attempt: 1,
        metadata,
      },
    });
  }
}
