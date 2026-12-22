import { readAutopilotRunCosts } from './telegram-ai-posting-autopilot-costs';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MAX_TELEGRAM_AI_POSTING_BATCH_SIZE } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  telegramAiPostingGenerationErrorCode,
  telegramAiPostingGenerationFailures,
} from './telegram-ai-posting-generation-outcome';
import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';
import { TelegramAiPostingTestRunService } from './telegram-ai-posting-test-run.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';
import { classifyAutopilotError, coordinatedScheduleRetry } from './telegram-ai-posting-autopilot-error';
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
import { markTelegramAiPostingRunForReview } from './telegram-ai-posting-review-queue';
import { telegramAiPostingPostcardProfile } from './telegram-channel-postcard-profile';
import {
  matchAutopilotPostcardSlots,
  postcardRecoveryPlan,
  postcardSlotDaypart,
} from './telegram-ai-posting-postcard-slots';

import { AutopilotInlineButtonsRejected } from './telegram-posts.errors';
import { coordinatedCoverage } from './telegram-ai-posting-coordinated-window';

export const COORDINATED_SLOT_INTENT = 'COORDINATED_SLOT_INTENT';

const DAY_MS = 86_400_000;
const MAX_SCHEDULE_PER_RUN = 40;
/** An owner batch of N may spend up to this many generation attempts to end with N saved drafts. */
const BATCH_ATTEMPT_FACTOR = 2;
const MAX_CONCURRENT_BUTTON_REJECTIONS = 3;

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
    window?: { start: Date; end: Date },
    forceStockOnly = false,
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
      timezone: 'Europe/Warsaw',
      coverageDays: 0,
      ...(window ? { coveredThrough: null as string | null, openSlots: null as number | null, firstGapAt: null as string | null } : {}),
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
    const stockOnly = forceStockOnly || Boolean(window) || usesAutopilotStockOnly(settings.configuration);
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
    // Filter keyboard drafts before the bounded stock lookup consumes candidate slots.
    // The publisher still rejects a keyboard added concurrently to a chosen draft.
    const compatibleStock = window && autopilotScheduleViaBot
      ? { ...draftWhere, AND: [...draftWhere.AND, {
        OR: [{ buttonRows: { equals: [] } }, { buttonRows: { equals: Prisma.AnyNull } }],
      }] }
      : draftWhere;
    const previous = settings.autopilotLastSummary;
    const pendingThrough =
      previous &&
      typeof previous === 'object' &&
      !Array.isArray(previous) &&
      typeof previous.refillThrough === 'string'
        ? Date.parse(previous.refillThrough)
        : 0;
    const threshold = +now + AUTOPILOT_REFILL_DAYS * DAY_MS;
    const horizon = +now + coverageDays * DAY_MS;
    const through = window ? +window.end :
      pendingThrough >= threshold && pendingThrough <= horizon
        ? pendingThrough
        : horizon;
    const occurrences = await this.schedule.occurrencesByChannels(userId, {
      channelIds: telegramChannelId,
      from: (window?.start ?? now).toISOString(),
      to: new Date(through).toISOString(),
    });
    const rows = occurrences[telegramChannelId] ?? [];
    const protectedTimes = new Set(window ? rows.filter((slot) => slot.kind !== 'CONTENT')
      .map((slot) => slot.scheduledAt) : []);
    const content = autopilotContentSlots(window ? rows
      .filter((slot) => !protectedTimes.has(slot.scheduledAt))
      .map((slot) => slot.state === 'PAST' ? { ...slot, state: 'AVAILABLE' as const } : slot) : rows,
      Boolean(window))
      .filter(({ scheduledAt }) => window || !postcardAutopilot || postcardSlotDaypart(scheduledAt));
    const occupied = new Map(content.filter((slot) => slot.state === 'OCCUPIED')
      .map((slot) => [slot.scheduledAt, slot.postId]));
    const intents = window ? await this.prisma.telegramAiPostingAutopilotStage.findMany({
      where: { runId, stage: COORDINATED_SLOT_INTENT, status: 'PENDING' },
      select: { postId: true, metadata: true },
    }) : [];
    const unresolved = intents.filter(({ postId, metadata }) =>
      postId && typeof metadata === 'string' && occupied.get(metadata) !== postId);
    const fencedSlots = new Set(unresolved.map(({ metadata }) => metadata));
    if (fencedSlots.size) summary.errors.push('UNCERTAIN_SCHEDULE_ADMISSION');
    const available = content.filter((slot) => slot.state === 'AVAILABLE' && !fencedSlots.has(slot.scheduledAt) &&
      (!window || (Date.parse(slot.scheduledAt) > +now &&
        (!postcardAutopilot || postcardSlotDaypart(slot.scheduledAt)))));
    summary.timezone = content[0]?.timezone ?? summary.timezone;
    const holes = available.some((slot) => Date.parse(slot.scheduledAt) < threshold);
    const vacancies = (window || holes || through === pendingThrough) && !reviewOnly ? available : [];
    const readyBefore = await this.prisma.telegramManagedPost.count({
      where: draftWhere,
    });
    summary.criticalDraftThreshold = Math.ceil(
      cadence.plannedPerDay * AUTOPILOT_REFILL_DAYS,
    );

    let stopped = false;
    let additionalFailures = 0;
    const used = new Set(unresolved.flatMap(({ postId }) => postId ? [postId] : []));
    const freshIds: string[] = [];
    const slots = window ? vacancies : vacancies.slice(0, MAX_SCHEDULE_PER_RUN);
    const attemptedSlots = new Set<string>();
    const fillPass = async (availableSlots: typeof slots, freshIds: string[]) => {
      const limit = availableSlots.length;
      if (limit <= 0) return;
      await this.stage(runId, 'SCHEDULE_DRAFTS', { vacantSlots: limit });
      const stockAssignments = async () => {
        const fresh = freshIds.slice(0, limit);
        const existing = fresh.length < limit
          ? await this.prisma.telegramManagedPost.findMany({
              where: { ...compatibleStock, id: { notIn: [...used, ...fresh] } },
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
        ? await matchAutopilotPostcardSlots(this.prisma, compatibleStock, availableSlots, used)
        : await stockAssignments();
      for (const { draft, slot } of assignments) {
        if (!(await lease())) {
          stopped = true;
          break;
        }
        attemptedSlots.add(slot.scheduledAt);
        used.add(draft);
        const intent = window ? await this.prisma.telegramAiPostingAutopilotStage.create({
          data: { runId, stage: COORDINATED_SLOT_INTENT, status: 'PENDING',
            postId: draft, metadata: slot.scheduledAt },
          select: { id: true },
        }) : null;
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
          occupied.set(slot.scheduledAt, draft);
          if (window) intents.push({ postId: draft, metadata: slot.scheduledAt });
          summary.scheduleMode =
            summary.scheduleMode === 'NO_SCHEDULE' ||
            summary.scheduleMode === scheduled.scheduleMode
              ? (scheduled.scheduleMode ?? 'NO_SCHEDULE')
              : 'MIXED';
          summary.scheduled++;
        } catch (error) {
          if (intent) {
            const retry = coordinatedScheduleRetry(error, autopilotScheduleViaBot);
            if (retry || error instanceof AutopilotInlineButtonsRejected) {
              await this.prisma.telegramAiPostingAutopilotStage.update({
                where: { id: intent.id }, data: { status: 'REJECTED', completedAt: new Date() },
              });
              if (retry) throw retry;
              return true;
            }
          }
          summary.errors.push(classifyAutopilotError(error));
          break;
        }
      }
    };

    const fill = async (availableSlots: typeof slots, freshIds: string[] = []) => {
      let pending = availableSlots;
      for (let rejected = 0; rejected < MAX_CONCURRENT_BUTTON_REJECTIONS; rejected++) {
        if (!(await fillPass(pending, freshIds))) return;
        pending = pending.filter(({ scheduledAt }) => !occupied.has(scheduledAt));
      }
      summary.errors.push('INCOMPATIBLE_STOCK_SCAN_LIMIT');
    };

    if (postcardAutopilot) await fill(slots);
    const postcardGaps = postcardAutopilot
      ? slots.filter(({ scheduledAt }) => !attemptedSlots.has(scheduledAt))
      : [];
    const scheduledBeforeRecovery = summary.scheduled;
    const recoveryPlan = stockOnly ? [] : postcardRecoveryPlan(settings.configuration, postcardGaps);
    const resumeTopUp =
      !!previous &&
      typeof previous === 'object' &&
      !Array.isArray(previous) &&
      previous.topUpPending === true &&
      readyBefore < targetReadyDrafts + slots.length;
    const batchRequest = reviewOnly || stockOnly ? 0 : readAutopilotBatchRequest(previous);
    const needsStockRefill = !stockOnly && (
      resumeTopUp ||
      readyBefore < autopilotRestartThreshold(targetReadyDrafts) + slots.length
    );
    const needsRefill = batchRequest > 0 ||
      (postcardGaps.length ? recoveryPlan.length > 0 : needsStockRefill);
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
    const remaining = slots.filter((slot) => !attemptedSlots.has(slot.scheduledAt));
    const stockAfterScheduling = readyBefore - summary.scheduled;
    // A batch request ignores the stock cap and aims at N fresh drafts; rejected attempts are replaced
    // until N are saved or the attempt budget (twice N) is spent.
    const requested = batchRequest > 0
      ? batchRequest * BATCH_ATTEMPT_FACTOR
      : postcardGaps.length
        ? recoveryPlan.reduce((total, target) => total + target.count, 0)
        : needsStockRefill
          ? Math.max(0, targetReadyDrafts - stockAfterScheduling + remaining.length)
          : 0;
    const amount = reviewOnly ? Math.min(MAX_TELEGRAM_AI_POSTING_BATCH_SIZE, requested) : requested;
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
          const targets = (batchRequest === 0 ? recoveryPlan : []).values();
          // A failed draft still consumes a slot in this refill's generation budget.
          for (let attempted = 0; attempted < amount; ) {
            const current = await lease(true);
            if (!current || usesAutopilotStockOnly(current.configuration)) {
              stopped = true;
              break;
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
                break;
              }
            }
            const missing = batchRequest > 0 ? batchRequest - freshIds.length : amount - attempted;
            if (missing <= 0) break;
            const target = targets.next().value;
            const count = target?.count ?? Math.min(
              MAX_TELEGRAM_AI_POSTING_BATCH_SIZE,
              amount - attempted,
              missing,
            );
            attempted += count;
            const readyBeforeBatch = freshIds.length;
            let generated: Awaited<ReturnType<TelegramAiPostingGeneratorService['generate']>>;
            try {
              generated = target
                ? await this.generator.generate(userId, telegramChannelId, count, 'AUTOMATIC', runId,
                  undefined, undefined, undefined, undefined, target.rubricIds)
                : await this.generator.generate(userId, telegramChannelId, count, 'AUTOMATIC', runId);
            } catch (error) {
              const code = telegramAiPostingGenerationErrorCode(error);
              if (!target || (code !== 'AI_POSTING_NO_DRAFTS_CREATED' &&
                  code !== 'AI_POSTING_TOPIC_REPETITION')) throw error;
              const failures = telegramAiPostingGenerationFailures(error)
                .map(({ code }) => classifyAutopilotError(new Error(code)));
              summary.errors.push(classifyAutopilotError(error), ...failures);
              if (failures.includes('AI_BUDGET_OR_QUOTA') || failures.includes('AI_API_UNAVAILABLE'))
                break;
              continue;
            }
            const failures = generated.failures.map(({ code }) => classifyAutopilotError(new Error(code)));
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
              if (savedPostId) {
                freshIds.push(savedPostId);
                summary.generated++;
                if (item.editorialMetadata?.sphere?.name)
                  summary.spheres.push(item.editorialMetadata.sphere.name);
                if (item.editorialMetadata?.rubric?.name)
                  summary.rubrics.push(item.editorialMetadata.rubric.name);
              }
            }
            if (reviewOnly)
              await markTelegramAiPostingRunForReview(
                this.prisma,
                workspaceId,
                generated.runId,
              );
            if (stopped || reviewOnly || failures.includes('AI_BUDGET_OR_QUOTA') ||
                (target && failures.includes('AI_API_UNAVAILABLE')) ||
                (!target && freshIds.length === readyBeforeBatch))
              break;
          }
        } catch (error) {
          summary.errors.push(classifyAutopilotError(error));
          // A wholly failed batch throws with its per-item failures in the response.
          additionalFailures = Math.max(0, telegramAiPostingGenerationFailures(error).length - 1);
        }
        if (!stopped && !summary.errors.includes('SLOT_CONFLICT')) {
          const freshSlots = remaining.filter((slot) => reservedSlots.has(slot.scheduledAt)).slice(0, freshIds.length);
          const remainingSlots = remaining.filter((slot) => !freshSlots.includes(slot));
          await fill([...freshSlots, ...remainingSlots], freshIds);
        }
      }
    }
    summary.readyDrafts = await this.prisma.telegramManagedPost.count({
      where: draftWhere,
    });
    summary.scheduledInWindow = occupied.size;
    summary.scheduledThrough = [...occupied.keys()].sort().at(-1) ?? null;
    const firstGap = content.find((slot) => !occupied.has(slot.scheduledAt));
    if (window) {
      summary.reportPostIds = [...new Set(intents.flatMap(({ postId, metadata }) =>
        postId && typeof metadata === 'string' && occupied.get(metadata) === postId ? [postId] : []))];
      summary.scheduled = summary.reportPostIds.length;
      if (summary.scheduled && summary.scheduleMode === 'NO_SCHEDULE')
        summary.scheduleMode = autopilotScheduleViaBot ? 'LOCAL' : 'TELEGRAM_NATIVE';
      summary.coveredThrough = content.length ? coordinatedCoverage(window.end, firstGap?.scheduledAt) : null;
      summary.firstGapAt = firstGap?.scheduledAt ?? null;
      summary.openSlots = content.filter((slot) => !occupied.has(slot.scheduledAt)).length;
    }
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
    summary.topUpPending =
      needsRefill && batchRequest === 0 &&
      (stopped || summary.errors.length > 0) &&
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
    summary.nextCheckHours = stalledPostcardRecovery
      ? 24
      : summary.errors.length
      ? 6
      : !reviewOnly &&
          ((!stockOnly && summary.readyDrafts < autopilotRestartThreshold(targetReadyDrafts)) ||
            summary.topUpPending ||
            summary.refillThrough !== null)
        ? 2
        : 24;
    summary.spheres = [...new Set(summary.spheres)];
    summary.rubrics = [...new Set(summary.rubrics)];
    return {
      ...summary,
      errorCount,
      reportPostIds: window ? summary.reportPostIds : freshIds,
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
