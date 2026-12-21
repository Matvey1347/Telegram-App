import { readAutopilotRunCosts } from './telegram-ai-posting-autopilot-costs';
import { HttpException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { appendChannelEndingSignature, MAX_TELEGRAM_AI_POSTING_BATCH_SIZE } from '@telegram-system/shared';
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
import { markTelegramAiPostingRunForReview } from './telegram-ai-posting-review-queue';
import { telegramAiPostingPostcardProfile } from './telegram-channel-postcard-profile';
import {
  matchAutopilotPostcardSlots,
  postcardRecoveryPlan,
  postcardSlotDaypart,
} from './telegram-ai-posting-postcard-slots';

import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { isWomenPowerChannel } from './telegram-ai-posting-visual-direction';
import {
  dailyEditorialProfile,
  dailyEditorialSlotLength,
  hasDailyEditorialPlan,
  matchDailyEditorialSlots,
} from './telegram-ai-posting-daily-editorial-slots';

const DAY_MS = 86_400_000;
const MAX_SCHEDULE_PER_RUN = 40;
/** An owner batch of N may spend up to this many generation attempts to end with N saved drafts. */
const BATCH_ATTEMPT_FACTOR = 2;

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
        select: {
          title: true,
          username: true,
          description: true,
          inviteLink: true,
          defaultInviteLink: { select: { url: true, isRevoked: true } },
          publicInviteLink: { select: { url: true, isRevoked: true } },
          presentationIcon: true,
        },
      }),
    ]);
    summary.channelTitle = channel?.title ?? '';
    const configuration = settings.configuration;
    const autopilotScheduleViaBot = usesAutopilotBotApi(configuration);
    const stockOnly = usesAutopilotStockOnly(configuration);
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
    const dailyEditorial = !reviewOnly && isWomenPowerChannel({
      channelTitle: channel?.title, channelUsername: channel?.username,
    }) ? dailyEditorialProfile(configuration, appendChannelEndingSignature('', {
      ...channel,
      mainInviteLink: channel?.defaultInviteLink?.isRevoked ? null : channel?.defaultInviteLink?.url,
      publicInviteLink: channel?.publicInviteLink?.isRevoked ? null : channel?.publicInviteLink?.url,
      presentationIconPresentation: iconToResolvedEmoji(channel?.presentationIcon ?? null),
    })) : undefined;
    const matchStock = postcardAutopilot || Boolean(dailyEditorial);
    const draftWhere = autopilotReadyDraftWhere(
      scope,
      new Date(+now - settings.draftExpirationDays * DAY_MS),
    );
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
    const through =
      pendingThrough >= threshold && pendingThrough <= horizon
        ? pendingThrough
        : horizon;
    const occurrences = await this.schedule.occurrencesByChannels(userId, {
      channelIds: telegramChannelId,
      from: now.toISOString(),
      to: new Date(through).toISOString(),
    });
    const channelOccurrences = occurrences[telegramChannelId] ?? [];
    if (dailyEditorial && !hasDailyEditorialPlan(channelOccurrences)) {
      summary.status = 'FAILED';
      summary.errors.push('PUBLICATION_PLAN_REQUIRED');
      summary.errorCount = 1;
      return summary;
    }
    const content = autopilotContentSlots(channelOccurrences)
      .filter(({ isOptional, scheduledAt }) => {
        if (dailyEditorial) return !isOptional && Date.parse(scheduledAt) >= +now && dailyEditorialSlotLength(scheduledAt);
        return !postcardAutopilot || postcardSlotDaypart(scheduledAt);
      });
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
    let additionalFailures = 0;
    const candidateErrors: string[] = [];
    const used = new Set<string>();
    const freshIds: string[] = [];
    const slots = vacancies.slice(0, MAX_SCHEDULE_PER_RUN);
    const attemptedSlots = new Set<string>();
    const fill = async (availableSlots: typeof slots, freshIds: string[] = []) => {
      const limit = availableSlots.length;
      if (limit <= 0) return;
      await this.stage(runId, 'SCHEDULE_DRAFTS', { vacantSlots: limit });
      const stockAssignments = async () => {
        const fresh = freshIds.slice(0, limit);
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
        : dailyEditorial
          ? await matchDailyEditorialSlots(this.prisma, draftWhere, telegramChannelId, availableSlots, used, dailyEditorial)
          : await stockAssignments();
      for (const assignment of assignments) {
        const { draft, slot } = assignment;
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
            Boolean(dailyEditorial) || autopilotScheduleViaBot,
            ...('expectedUpdatedAt' in assignment && assignment.expectedUpdatedAt instanceof Date
              ? [assignment.expectedUpdatedAt] as const
              : []),
          );
          occupied.add(slot.scheduledAt);
          summary.scheduleMode =
            summary.scheduleMode === 'NO_SCHEDULE' ||
            summary.scheduleMode === scheduled.scheduleMode
              ? (scheduled.scheduleMode ?? 'NO_SCHEDULE')
              : 'MIXED';
          summary.scheduled++;
        } catch (error) {
          const response = error instanceof HttpException ? error.getResponse() : null;
          if (dailyEditorial && response && typeof response === 'object' && 'code' in response &&
              (response.code === 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING' ||
               response.code === 'TELEGRAM_MANAGED_POST_NOT_FOUND' ||
               response.code === 'TELEGRAM_AUTOPILOT_DRAFT_INLINE_BUTTONS')) {
            attemptedSlots.delete(slot.scheduledAt);
            candidateErrors.push(classifyAutopilotError(error));
            continue;
          }
          summary.errors.push(classifyAutopilotError(error));
          break;
        }
      }
    };

    if (matchStock) await fill(slots);
    const editorialGaps = dailyEditorial && !stockOnly
      ? slots.filter(({ scheduledAt }) => !attemptedSlots.has(scheduledAt))
      : [];
    const editorialTargets = editorialGaps.flatMap(({ scheduledAt }) => {
      const length = dailyEditorialSlotLength(scheduledAt);
      return length && dailyEditorial?.hasLength(length) ? [length] : [];
    }).slice(0, 4);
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
      (editorialGaps.length ? editorialTargets.length > 0
        : postcardGaps.length ? recoveryPlan.length > 0 : needsStockRefill);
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
    const freshSlotTarget = !matchStock && canGenerate && slots.length > 1
      ? Math.min(Math.floor(slots.length / 2), MAX_TELEGRAM_AI_POSTING_BATCH_SIZE)
      : 0;
    const reservedSlots = new Set(Array.from({ length: freshSlotTarget }, (_, index) =>
      slots[Math.floor((index + 0.5) * slots.length / freshSlotTarget)].scheduledAt));
    if (!matchStock) await fill(slots.filter(({ scheduledAt }) => !reservedSlots.has(scheduledAt)));
    const remaining = slots.filter((slot) => !attemptedSlots.has(slot.scheduledAt));
    const stockAfterScheduling = readyBefore - summary.scheduled;
    // A batch request ignores the stock cap and aims at N fresh drafts; rejected attempts are replaced
    // until N are saved or the attempt budget (twice N) is spent.
    const requested = batchRequest > 0
      ? batchRequest * BATCH_ATTEMPT_FACTOR
      : editorialGaps.length
        ? editorialTargets.length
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
            const targetLengths = batchRequest === 0 && editorialTargets.length
              ? editorialTargets.slice(attempted - count, attempted)
              : undefined;
            let generated: Awaited<ReturnType<TelegramAiPostingGeneratorService['generate']>>;
            try {
              generated = target
                ? await this.generator.generate(userId, telegramChannelId, count, 'AUTOMATIC', runId,
                  undefined, undefined, undefined, undefined, target.rubricIds)
                : targetLengths
                  ? await this.generator.generate(userId, telegramChannelId, count, 'AUTOMATIC', runId,
                      undefined, undefined, undefined, undefined, undefined, targetLengths)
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
            const reviewOptions: [value?: string, editorialAutopilot?: boolean] =
              dailyEditorial ? [undefined, true] : [];
            for (const [index, item] of generated.generated.entries()) {
              if (reviewOnly || item.mediaReadiness !== 'READY' || !item.imageUrl)
                continue;
              if (targetLengths) {
                const expected = targetLengths[item.publicationIndex ?? index];
                if (!expected || item.editorialMetadata?.length?.id !== expected ||
                    dailyEditorial?.match(item.text, expected, item.editorialMetadata?.rubric?.name ?? null, item.editorialMetadata) !== expected)
                  continue;
              }
              if (!(await lease())) {
                stopped = true;
                break;
              }
              try {
                const approved = await this.testRuns.reviewPublication(
                  userId,
                  telegramChannelId,
                  generated.runId,
                  index,
                  version,
                  'approve',
                  ...reviewOptions,
                );
                version = approved.version;
                const saved = await this.testRuns.reviewPublication(
                  userId,
                  telegramChannelId,
                  generated.runId,
                  index,
                  version,
                  'save',
                  ...reviewOptions,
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
              } catch (error) {
                if (!dailyEditorial || (error instanceof Error && error.message === 'AI_POSTING_TEST_RUN_CHANGED'))
                  throw error;
                summary.errors.push(classifyAutopilotError(error));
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
        if (!stopped && !summary.errors.includes('SLOT_CONFLICT') && (!dailyEditorial || freshIds.length)) {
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
    summary.errors.push(...candidateErrors);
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
    const stalledRecovery = (postcardGaps.length > 0 || editorialGaps.length > 0) && batchRequest === 0 &&
      summary.scheduled === scheduledBeforeRecovery;
    summary.nextCheckHours = stalledRecovery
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
