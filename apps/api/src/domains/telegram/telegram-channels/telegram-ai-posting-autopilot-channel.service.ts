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
import type { TelegramAiPostingReadySaver } from './telegram-ai-posting-generation-store';
import { TelegramAiPostingTestRunService } from './telegram-ai-posting-test-run.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';
import { AI_POSTING_REPEAT_CODE } from './telegram-ai-posting-repeat-guard';
import { classifyAutopilotError } from './telegram-ai-posting-autopilot-error';
import { takeDraftForSlot, draftIsEmojiVote } from './telegram-ai-posting-vote-day-slots';
import { automaticContentSlots } from './telegram-automatic-content-slots';
import { slotsOutsideAdTops } from './telegram-ad-tops';
import { draftLengthId } from './telegram-ai-posting-slot-lengths';
import { readAutopilotBatchRequest, trackAutopilotBatchRequest, withAutopilotLease } from './telegram-ai-posting-autopilot-batch-request';
import { readAutopilotOccurrences } from './telegram-ai-posting-autopilot-occurrences';
import { missingHolidays, placeHolidayDrafts } from './telegram-ai-posting-autopilot-holidays';
import { draftDateWindow, fitsDateWindow, isHolidayWindow, seasonTargets, seasonWindow, slotLocalDay, type TelegramAiPostingDateWindow } from './telegram-ai-posting-date-window';
import { readWantedSlotLengths } from './telegram-ai-posting-slot-length-plan';
import { publicationScheduleLocalDateFormatter, publicationScheduleLocalDateParts } from './telegram-publication-schedule-times';
import { noteScheduleAttempt } from './telegram-ai-posting-autopilot-run-progress';
import { AI_RATE_LIMITED } from '../../operations/ai/ai-spend-guard';
import {
  effectiveAutopilotCoverageDays,
  AUTOPILOT_LEASE_MS,
  AUTOPILOT_ORDINARY_COVERAGE_DAYS,
  AUTOPILOT_REFILL_DAYS,
  autopilotRestartThreshold,
  readAutopilotStockTarget,
  usesAutopilotBotApi,
  usesAutopilotStockOnly,
  autopilotReadyDraftWhere,
  autopilotContentSlots,
  automaticPostingAiAvailable,
  monthlyAiLimitReached,
  postsOnSubscription,
  readAutopilotCadence,
} from './telegram-ai-posting-autopilot-policy';
import { sharedBatchCoveredThrough, type SharedBatchRun } from './telegram-ai-posting-autopilot-shared-batch';
import { markTelegramAiPostingRunForReview } from './telegram-ai-posting-review-queue';
import { telegramAiPostingPostcardProfile } from './telegram-channel-postcard-profile';
import {
  loadAutopilotPostcardStock,
  postcardRecoveryPlan,
  postcardSlotDaypart,
} from './telegram-ai-posting-postcard-slots';

import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';

const DAY_MS = 86_400_000;
const MAX_SCHEDULE_PER_RUN = 40;
/** A batch of N may spend up to this many attempts to end with N saved drafts: an owner batch
 * replaces every rejected draft, an ordinary top-up only those that repeat a post of the channel. */
const BATCH_ATTEMPT_FACTOR = 2;
/** The request rate limit passes in a minute: its slot must not wait for the usual error retry. */
const RATE_LIMITED_RETRY_HOURS = 0.25;
/** A top-up that is saving drafts continues at once; its report waits for the full reserve. */
const TOP_UP_RETRY_HOURS = 0.25;
/** Rejected drafts are ordinary: only this many batches in a row with nothing saved end a run. */
const MAX_EMPTY_BATCHES = 3;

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
    /** One common horizon: only ready drafts, every free slot through its end. */
    sharedBatch?: SharedBatchRun,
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
      ...(sharedBatch ? { coveredThrough: null as string | null, openSlots: 0 } : {}),
      targetCoverageDays: AUTOPILOT_REFILL_DAYS,
      criticalDraftThreshold: 0,
      scheduleMode: 'NO_SCHEDULE',
      nextCheckHours: 24,
      errors: [] as string[],
      errorCount: 0,
      schedulingErrorCount: 0,
      skippedBrokenLinks: 0,
      rejectedRepeats: 0,
      skippedBrokenLinkIds: [] as string[],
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
    const stockOnly = Boolean(sharedBatch) || usesAutopilotStockOnly(settings.configuration);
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
      settings.configuration,
    );
    // The Bot API refuses a draft with buttons, and one refusal ends the whole fill.
    const stockWhere = sharedBatch && autopilotScheduleViaBot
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
    const longHorizon = !sharedBatch && coverageDays > AUTOPILOT_ORDINARY_COVERAGE_DAYS;
    // A long horizon is not held back by a refill started before it was widened.
    const pendingFrom = longHorizon ? horizon - AUTOPILOT_REFILL_DAYS * DAY_MS : threshold;
    const through = sharedBatch ? +sharedBatch.end :
      pendingThrough >= pendingFrom && pendingThrough <= horizon
        ? pendingThrough
        : horizon;
    const occurrences = await readAutopilotOccurrences(
      this.schedule, userId, telegramChannelId, +now, through,
    );
    const planned = autopilotContentSlots(occurrences)
      .filter(({ scheduledAt }) => sharedBatch || !postcardAutopilot || postcardSlotDaypart(scheduledAt));
    // Exclude intentional gaps before calculating coverage and the next refill.
    // Only the days of the asked slots are read, so a later fill of a year-long plan stays small.
    const withinDailyLimit = (slots: typeof planned) =>
      automaticContentSlots(
        this.prisma, scope, planned[0]?.timezone, slots,
        slots.map(({ scheduledAt }) => new Date(scheduledAt)), cadence,
      );
    const allowed = async (slots: typeof planned) =>
      withinDailyLimit(await slotsOutsideAdTops(this.prisma, scope, slots));
    const free = planned.filter((slot) => slot.state === 'AVAILABLE');
    const available = await allowed(free);
    const open = new Set(available);
    const content = planned.filter((slot) => slot.state === 'OCCUPIED' || open.has(slot));
    const occupied = new Set(
      content
        .filter((slot) => slot.state === 'OCCUPIED')
        .map((slot) => slot.scheduledAt),
    );
    summary.timezone = content[0]?.timezone ?? summary.timezone;
    const soon = (slot: (typeof planned)[number]) =>
      Date.parse(slot.scheduledAt) < threshold;
    // Ads holding every free slot of the refill window must not stop the days after it.
    const holes = available.some(soon) || (await withinDailyLimit(free.filter(soon))).length > 0;
    // The days a widened horizon opened are filled at once; a few freed slots still wait for an ordinary refill.
    const unplannedDays = longHorizon &&
      available.length >= Math.max(1, cadence.plannedPerDay * AUTOPILOT_REFILL_DAYS);
    const vacancies =
      (sharedBatch || holes || unplannedDays || through === pendingThrough) && !reviewOnly ? available : [];
    const readyBefore = await this.prisma.telegramManagedPost.count({
      where: draftWhere,
    });
    summary.criticalDraftThreshold = Math.ceil(
      cadence.plannedPerDay * AUTOPILOT_REFILL_DAYS,
    );

    let stopped = false;
    let additionalFailures = 0;
    let rateLimited = false;
    let slotsBusy = false;
    const noteRateLimit = (codes: string[]) => {
      rateLimited ||= codes.includes(AI_RATE_LIMITED);
      slotsBusy ||= codes.includes('AI_CAPACITY_EXHAUSTED');
    };
    /** A repeat of a channel post is an ordinary rejection: counted in the report, not an error. */
    const noteFailures = (codes: string[]) => {
      noteRateLimit(codes);
      const failed = codes.filter((code) => code !== AI_POSTING_REPEAT_CODE);
      summary.rejectedRepeats += codes.length - failed.length;
      return failed.map((code) => classifyAutopilotError(new Error(code)));
    };
    const errorFailures = (error: unknown) =>
      noteFailures(telegramAiPostingGenerationFailures(error).map(({ code }) => String(code)));
    const used = new Set<string>(sharedBatch?.triedPostIds);
    const freshIds: string[] = [];
    const scheduledIds: string[] = [];
    const holidayErrors: string[] = [];
    let holidayPlaced = false;
    const skipBrokenDraft = async (draft: string) => {
      const unchanged = await this.prisma.telegramManagedPost.findFirst({
        where: { id: draft, workspaceId, telegramChannelId, status: 'DRAFT' },
        select: { id: true },
      });
      if (!unchanged) return false;
      if (!summary.skippedBrokenLinkIds.includes(draft)) summary.skippedBrokenLinkIds.push(draft);
      summary.skippedBrokenLinks = summary.skippedBrokenLinkIds.length;
      return true;
    };
    const placeHolidays = async () => {
      if (reviewOnly || stopped) return;
      const errors = await placeHolidayDrafts({
        prisma: this.prisma, publication: this.publication, scope, userId,
        viaBot: autopilotScheduleViaBot, draftWhere: stockWhere, slots: planned, allowed,
        before: async (draftId) => {
          stopped ||= !(await lease());
          if (!stopped) await noteScheduleAttempt(this.prisma, runId, draftId);
          return !stopped;
        },
        placed: (draftId, scheduledAt, scheduleMode) => {
          used.add(draftId);
          holidayPlaced = true;
          noteScheduled(draftId, scheduledAt, scheduleMode);
        },
        skipped: skipBrokenDraft,
      });
      holidayErrors.push(...errors.map((error) => classifyAutopilotError(error)));
      summary.schedulingErrorCount += errors.length;
    };
    const noteScheduled = (draftId: string, scheduledAt: string, scheduleMode?: string | null) => {
      occupied.add(scheduledAt);
      summary.scheduleMode =
        summary.scheduleMode === 'NO_SCHEDULE' || summary.scheduleMode === scheduleMode
          ? (scheduleMode ?? 'NO_SCHEDULE')
          : 'MIXED';
      summary.scheduled++;
      scheduledIds.push(draftId);
    };
    await placeHolidays();
    const unfilled = vacancies.filter(({ scheduledAt }) => !occupied.has(scheduledAt));
    const slots = sharedBatch ? unfilled : unfilled.slice(0, MAX_SCHEDULE_PER_RUN);
    const attemptedSlots = new Set<string>();
    const localDay = (scheduledAt: string, timezone: string) => {
      const { year, month, day } = publicationScheduleLocalDateParts(
        new Date(scheduledAt),
        publicationScheduleLocalDateFormatter(timezone),
      );
      return `${year}-${month}-${day}`;
    };
    // One vote per local day across the whole run, counting votes already scheduled there.
    const voteDays = new Set<string>();
    const channelTimezone = content[0]?.timezone;
    // Postcard channels pick slots by daypart and never schedule reaction votes.
    if (channelTimezone && !postcardAutopilot && slots.length) {
      // A slot's whole local day counts: earlier today (already published) through the end of the last day.
      // Only the days this run may fill are read: each post brings its whole generation record.
      const scheduledPosts = await this.prisma.telegramManagedPost.findMany({
        where: {
          workspaceId: scope.workspaceId,
          telegramChannelId: scope.telegramChannelId,
          status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] },
          scheduledAt: {
            gte: new Date(Date.parse(slots[0].scheduledAt) - DAY_MS),
            lt: new Date(Date.parse(slots.at(-1)!.scheduledAt) + DAY_MS),
          },
          // A slot freed this week must not bring in the months up to the next open one.
          OR: [...new Set(slots.map(({ scheduledAt }) => Math.floor(Date.parse(scheduledAt) / DAY_MS)))].map((day) => ({
            scheduledAt: { gte: new Date((day - 1) * DAY_MS), lt: new Date((day + 2) * DAY_MS) },
          })),
          aiPostingGeneration: { isNot: null },
        },
        select: { scheduledAt: true, aiPostingGeneration: { select: { modelUsage: true } } },
      });
      for (const post of scheduledPosts)
        if (post.scheduledAt && draftIsEmojiVote(post.aiPostingGeneration?.modelUsage))
          voteDays.add(localDay(post.scheduledAt.toISOString(), channelTimezone));
    }
    const fill = async (requestedSlots: typeof slots, freshIds: string[] = []) => {
      // An ad may have been sold or a post moved during generation.
      const availableSlots = await allowed(requestedSlots);
      const limit = availableSlots.length;
      if (limit <= 0) return;
      await this.stage(runId, 'SCHEDULE_DRAFTS', { vacantSlots: limit });
      const slotDay = (slot: (typeof slots)[number]) => localDay(slot.scheduledAt, slot.timezone);
      const loadStock = async () => {
        const fresh = freshIds.slice(0, limit);
        const select = { id: true, text: true, aiPostingGeneration: { select: { modelUsage: true } } } as const;
        const freshRows = fresh.length
          ? await this.prisma.telegramManagedPost.findMany({ where: { id: { in: fresh } }, select })
          : [];
        // Every stock draft is read: a vote skipped for its day must not leave a slot empty.
        const stock = await this.prisma.telegramManagedPost.findMany({
          where: { ...stockWhere, id: { notIn: [...used, ...fresh] } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select,
        });
        const rowById = new Map([...freshRows, ...stock].map((row) => [row.id, row]));
        const queue = [...fresh, ...stock.map(({ id }) => id)].map((id) => {
          const row = rowById.get(id);
          const modelUsage = row?.aiPostingGeneration?.modelUsage;
          return {
            id, vote: draftIsEmojiVote(modelUsage), window: draftDateWindow(modelUsage),
            lengthId: draftLengthId(settings.configuration, modelUsage, row?.text ?? ''),
          };
        });
        const wanted = await readWantedSlotLengths(
          this.schedule, userId, telegramChannelId, settings.configuration,
          new Date(availableSlots[0].scheduledAt), Date.parse(availableSlots.at(-1)!.scheduledAt), slotDay,
        );
        const pending = queue.filter(({ id, window }) => !used.has(id) && !isHolidayWindow(window));
        return (slot: (typeof slots)[number]) =>
          takeDraftForSlot(pending, slot, slotDay, voteDays, (at) => wanted.get(at.scheduledAt),
            ({ window }, at) => fitsDateWindow(window, slotLocalDay(at.scheduledAt, at.timezone)));
      };
      const nextDraft = postcardAutopilot
        ? await loadAutopilotPostcardStock(this.prisma, stockWhere, used)
        : await loadStock();
      let rejected = 0;
      for (const slot of availableSlots) {
        const dayHadVote = voteDays.has(slotDay(slot));
        for (let draft = nextDraft(slot); draft; draft = nextDraft(slot)) {
          if (!(await lease())) {
            stopped = true;
            return;
          }
          used.add(draft);
          try {
            await noteScheduleAttempt(this.prisma, runId, draft);
            const scheduled = await this.publication.scheduleManagedPostForUser(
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
            attemptedSlots.add(slot.scheduledAt);
            noteScheduled(draft, slot.scheduledAt, scheduled.scheduleMode);
            break;
          } catch (error) {
            const unchangedDraft = error instanceof UnresolvedManagedPostLinksError && await skipBrokenDraft(draft);
            if (unchangedDraft) {
              // Only skip when the scheduling refusal left the draft in stock.
              if (!dayHadVote) voteDays.delete(slotDay(slot));
              rejected++;
              if (rejected >= MAX_SCHEDULE_PER_RUN) return;
              continue;
            }
            attemptedSlots.add(slot.scheduledAt);
            summary.errors.push(classifyAutopilotError(error));
            summary.schedulingErrorCount++;
            return;
          }
        }
      }
    };

    if (postcardAutopilot) await fill(slots);
    const postcardGaps = postcardAutopilot
      ? slots.filter(({ scheduledAt }) => !attemptedSlots.has(scheduledAt))
      : [];
    const scheduledBeforeRecovery = summary.scheduled;
    const recoveryPlan = stockOnly ? [] : postcardRecoveryPlan(settings.configuration, postcardGaps);
    const interrupted =
      !!previous &&
      typeof previous === 'object' &&
      !Array.isArray(previous) &&
      previous.topUpPending === true;
    const resumeTopUp =
      interrupted &&
      readyBefore < targetReadyDrafts + slots.length;
    const batchRequest = reviewOnly || stockOnly ? 0 : readAutopilotBatchRequest(previous);
    let needsStockRefill = !stockOnly && (
      resumeTopUp ||
      readyBefore < autopilotRestartThreshold(targetReadyDrafts) + slots.length
    );
    let needsRefill = batchRequest > 0 ||
      (postcardGaps.length ? recoveryPlan.length > 0 : needsStockRefill);
    const batch = trackAutopilotBatchRequest(this.prisma, scope, leaseOwner, previous);
    /** Counted under the live lease before any paid call; what this run does not save stays for the next one. */
    const beginBatchRequest = async () => {
      const started = await batch.begin();
      if (!started) stopped = true;
      return started;
    };
    const keepDraft = async (postId: string, metadata: unknown) => {
      const { sphere, rubric } = (metadata ?? {}) as { sphere?: { name?: string } | null; rubric?: { name?: string } | null };
      freshIds.push(postId);
      summary.generated++;
      if (sphere?.name) summary.spheres.push(sphere.name);
      if (rubric?.name) summary.rubrics.push(rubric.name);
      if (batchRequest > 0) await batch.saved();
    };
    const saveReady: TelegramAiPostingReadySaver | undefined = reviewOnly ? undefined
      : async ({ runId: testRunId, index, version, publication }) => {
        const saved = await this.testRuns.reviewPublication(
          userId, telegramChannelId, testRunId, index, version, 'save', undefined, true,
        );
        const savedPostId = saved.publications?.[index]?.savedPostId;
        if (!savedPostId) throw new Error('AI_POSTING_SAVE_FAILED');
        await keepDraft(savedPostId, publication.editorialMetadata);
        return { version: saved.version, savedPostId };
      };
    /** Saved before the first paid call: a stopped run or a killed process never writes its summary. */
    const markTopUpPending = () => this.prisma.telegramAiPostingSettings.updateMany({
      where: { ...leaseWhere, autopilotLeaseExpiresAt: { gt: new Date() } },
      data: { autopilotLastSummary: { ...(previous as Prisma.JsonObject | null), topUpPending: true } },
    });
    // At the limit no slot waits for new drafts: ready ones take them all at once,
    // even while the ChatGPT subscription can still write more.
    const holidays = reviewOnly || stockOnly || batchRequest > 0 ? []
      : await missingHolidays(this.prisma, scope, now, new Date(through), summary.timezone);
    let wantsDrafts = needsRefill || holidays.length > 0;
    let monthSpent = wantsDrafts && await monthlyAiLimitReached(this.prisma, workspaceId, now);
    let limitReached = monthSpent && !(await postsOnSubscription(this.prisma, workspaceId, now));
    let mayGenerate = wantsDrafts && !limitReached && !stopped && !summary.errors.length &&
      await lease() &&
      await automaticPostingAiAvailable(this.prisma, workspaceId);
    let canGenerate = needsRefill && mayGenerate;
    // Keep capacity for fresh posts without waiting on AI to secure all slots.
    const freshSlotTarget = !postcardAutopilot && canGenerate && !monthSpent && slots.length > 1
      ? Math.min(Math.floor(slots.length / 2), MAX_TELEGRAM_AI_POSTING_BATCH_SIZE)
      : 0;
    const reservedSlots = new Set(Array.from({ length: freshSlotTarget }, (_, index) =>
      slots[Math.floor((index + 0.5) * slots.length / freshSlotTarget)].scheduledAt));
    if (!postcardAutopilot) await fill(slots.filter(({ scheduledAt }) => !reservedSlots.has(scheduledAt)));
    const remaining = slots.filter((slot) => !attemptedSlots.has(slot.scheduledAt));
    if (!stockOnly && !needsRefill && summary.skippedBrokenLinks && remaining.length) {
      needsStockRefill = true;
      needsRefill = true;
      if (!wantsDrafts) {
        wantsDrafts = true;
        monthSpent = await monthlyAiLimitReached(this.prisma, workspaceId, now);
        limitReached = monthSpent && !(await postsOnSubscription(this.prisma, workspaceId, now));
        mayGenerate = !limitReached && !stopped && !summary.errors.length &&
          await lease() && await automaticPostingAiAvailable(this.prisma, workspaceId);
      }
      canGenerate = mayGenerate;
    }
    // Before the long top-up: a stopped run must not lose the nearest holidays.
    for (let index = 0; mayGenerate && !stopped && !summary.errors.length && index < holidays.length &&
        await lease(); index += MAX_TELEGRAM_AI_POSTING_BATCH_SIZE) {
      const batch = holidays.slice(index, index + MAX_TELEGRAM_AI_POSTING_BATCH_SIZE);
      try {
        const { failures } = await withAutopilotLease(this.prisma, leaseWhere, () =>
          this.generator.generate(userId, telegramChannelId, batch.length, 'AUTOMATIC', runId,
            undefined, undefined, undefined, undefined, undefined, saveReady, batch));
        holidayErrors.push(...noteFailures(failures.map(({ code }) => code)));
      } catch (error) {
        noteRateLimit([telegramAiPostingGenerationErrorCode(error)]);
        if (errorFailures(error).length) holidayErrors.push(classifyAutopilotError(error));
      }
    }
    if (holidays.length) await placeHolidays();
    // A holiday post may be new, and the one it replaced is a draft again: count instead of subtracting.
    const stockAfterScheduling = holidayPlaced
      ? await this.prisma.telegramManagedPost.count({ where: draftWhere })
      : readyBefore - summary.scheduled;
    // A batch request ignores the stock cap and aims at N fresh drafts; rejected attempts are replaced
    // until N are saved or the attempt budget (twice N) is spent.
    const requested = batchRequest > 0
      ? batchRequest * BATCH_ATTEMPT_FACTOR
      : postcardGaps.length
        ? recoveryPlan.reduce((total, target) => total + target.count, 0)
        : needsStockRefill
          ? Math.max(summary.skippedBrokenLinks ? remaining.length : 0, targetReadyDrafts - stockAfterScheduling + remaining.length)
          : 0;
    const amount = reviewOnly ? Math.min(MAX_TELEGRAM_AI_POSTING_BATCH_SIZE, requested) : requested;
    if (amount && !summary.errors.length && !stopped && (await lease()) &&
        (batchRequest === 0 || !canGenerate || (await beginBatchRequest()))) {
      if (!canGenerate) {
        summary.errors.push(limitReached ? 'AI_BUDGET_OR_QUOTA' : 'AI_AUTOMATIC_DISABLED');
      } else {
        if (batchRequest === 0) await markTopUpPending();
        try {
          await this.stage(runId, 'GENERATE_DRAFTS', {
            requested: amount,
            stockTarget: targetReadyDrafts,
          });
          const targets = (batchRequest === 0 ? recoveryPlan : []).values();
          // Cards are drawn for the season of the slots they will fill, not for today's.
          const seasons = postcardAutopilot && (batchRequest > 0 || !recoveryPlan.length)
            ? seasonTargets({
                amount, perDay: cadence.plannedPerDay,
                // Every free slot of the horizon, not only the first ones this run may fill.
                openDays: available.filter(({ scheduledAt }) => !occupied.has(scheduledAt)).map(({ scheduledAt, timezone }) => slotLocalDay(scheduledAt, timezone)),
                nextDay: slotLocalDay(new Date(Math.max(through, horizon)), summary.timezone),
                stock: (await this.prisma.telegramManagedPost.findMany({
                  where: draftWhere, select: { aiPostingGeneration: { select: { modelUsage: true } } },
                })).map((post) => draftDateWindow(post.aiPostingGeneration?.modelUsage)),
              })
            : [];
          const repeatsBefore = summary.rejectedRepeats;
          const attempts = () => batchRequest > 0 ? amount
            : Math.min(amount * BATCH_ATTEMPT_FACTOR, amount + summary.rejectedRepeats - repeatsBefore);
          let emptyBatches = 0;
          // An owner batch keeps its own rule: the first wholly empty batch ends it, unless it only repeated posts.
          const emptyLimit = batchRequest > 0 ? 1 : MAX_EMPTY_BATCHES;
          // Any other failed draft still consumes a slot in this refill's generation budget.
          for (let attempted = 0; attempted < attempts(); ) {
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
            const missing = batchRequest > 0 ? batchRequest - freshIds.length : attempts() - attempted;
            if (missing <= 0) break;
            const target = targets.next().value;
            const count = target?.count ?? Math.min(
              MAX_TELEGRAM_AI_POSTING_BATCH_SIZE,
              attempts() - attempted,
              missing,
            );
            const windows: TelegramAiPostingDateWindow[] = target
              ? target.slots.map((at) => seasonWindow(slotLocalDay(at, summary.timezone)))
              : seasons.slice(attempted, attempted + count);
            attempted += count;
            const readyBeforeBatch = freshIds.length;
            let generated: Awaited<ReturnType<TelegramAiPostingGeneratorService['generate']>>;
            try {
              generated = await withAutopilotLease(this.prisma, leaseWhere, () =>
                this.generator.generate(userId, telegramChannelId, count, 'AUTOMATIC', runId,
                  undefined, undefined, undefined, undefined, target?.rubricIds, saveReady,
                  ...(windows.length ? [windows] : [])));
            } catch (error) {
              const code = telegramAiPostingGenerationErrorCode(error);
              // Repeats alone never end an owner batch: it goes on with other topics within its attempts.
              const onlyRepeats = telegramAiPostingGenerationFailures(error).every(({ code }) => code === AI_POSTING_REPEAT_CODE);
              if ((batchRequest > 0 && !onlyRepeats) || (code !== 'AI_POSTING_NO_DRAFTS_CREATED' &&
                  code !== 'AI_POSTING_TOPIC_REPETITION')) throw error;
              const failures = errorFailures(error);
              if (failures.length) summary.errors.push(classifyAutopilotError(error), ...failures);
              if (batchRequest > 0) continue;
              if (failures.includes('AI_BUDGET_OR_QUOTA') ||
                  (target && failures.includes('AI_API_UNAVAILABLE')) ||
                  (!target && ++emptyBatches >= emptyLimit))
                break;
              continue;
            }
            const failures = noteFailures(generated.failures.map(({ code }) => code));
            summary.errors.push(...failures);
            if (reviewOnly) reviewDrafts = {
              testRunId: generated.runId,
              indices: generated.generated.flatMap((item) =>
                item.mediaReadiness === 'READY' && item.imageUrl ? [item.publicationIndex] : []),
            };
            let version = generated.version;
            for (const [index, item] of generated.generated.entries()) {
              if (reviewOnly || ('savedPostId' in item && item.savedPostId) || item.mediaReadiness !== 'READY' || !item.imageUrl)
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
              if (savedPostId) await keepDraft(savedPostId, item.editorialMetadata);
            }
            if (reviewOnly)
              await markTelegramAiPostingRunForReview(
                this.prisma,
                workspaceId,
                generated.runId,
              );
            if (stopped || reviewOnly || failures.includes('AI_BUDGET_OR_QUOTA') ||
                (target && failures.includes('AI_API_UNAVAILABLE')))
              break;
            emptyBatches = freshIds.length === readyBeforeBatch ? emptyBatches + 1 : 0;
            if (!target && emptyBatches >= emptyLimit) break;
          }
        } catch (error) {
          noteRateLimit([telegramAiPostingGenerationErrorCode(error)]);
          summary.errors.push(classifyAutopilotError(error));
          // A wholly failed batch throws with its per-item failures in the response.
          additionalFailures = Math.max(0, errorFailures(error).length - 1);
        }
        if (!stopped && !summary.errors.includes('SLOT_CONFLICT')) {
          const freshSlots = remaining.filter((slot) => reservedSlots.has(slot.scheduledAt)).slice(0, freshIds.length);
          const remainingSlots = remaining.filter((slot) => !freshSlots.includes(slot));
          await fill([...freshSlots, ...remainingSlots], freshIds);
        }
      }
    }
    summary.errors.push(...holidayErrors);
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
      : sharedBatch ? Math.ceil((through - +now) / DAY_MS) : coverageDays;
    if (sharedBatch) {
      summary.coveredThrough = sharedBatchCoveredThrough(sharedBatch, firstGap?.scheduledAt);
      summary.openSlots = content.filter((slot) => !occupied.has(slot.scheduledAt)).length;
    }
    if (!sharedBatch && vacancies.some((slot) => !occupied.has(slot.scheduledAt)))
      summary.refillThrough = new Date(through).toISOString();
    const errorCount = summary.errors.length + additionalFailures;
    summary.errors = [...new Set(summary.errors)];
    // A paused ("stock only") or owner-batch run does not attempt the top-up, so it must not forget it.
    summary.topUpPending =
      ((needsRefill && batchRequest === 0 && (stopped || summary.errors.length > 0 || summary.rejectedRepeats > 0)) ||
        (interrupted && (stockOnly || batchRequest > 0))) &&
      summary.readyDrafts < targetReadyDrafts;
    summary.status = stopped
      ? 'STOPPED'
      : summary.errors.length
        ? 'PARTIAL'
        : summary.coverageDays < AUTOPILOT_REFILL_DAYS && (!sharedBatch || firstGap)
          ? 'CRITICAL_COVERAGE'
          : 'COMPLETED';
    const stalledPostcardRecovery = postcardGaps.length > 0 && batchRequest === 0 &&
      summary.scheduled === scheduledBeforeRecovery;
    // Busy AI slots free up in minutes too, but must not make a real budget
    // stop look transient to the report.
    summary.nextCheckHours = rateLimited ||
      (slotsBusy && !summary.errors.includes('AI_BUDGET_OR_QUOTA'))
      ? RATE_LIMITED_RETRY_HOURS
      : stalledPostcardRecovery
      ? 24
      : summary.topUpPending && summary.generated > 0 && !postcardGaps.length &&
          !summary.errors.includes('AI_BUDGET_OR_QUOTA')
      ? TOP_UP_RETRY_HOURS
      : summary.errors.length || (summary.rejectedRepeats > 0 && !summary.generated && !reviewOnly)
      ? 6
      : !reviewOnly &&
          ((!stockOnly && summary.readyDrafts < autopilotRestartThreshold(targetReadyDrafts)) ||
            (!stockOnly && summary.topUpPending) ||
            summary.refillThrough !== null)
        ? 2
        : 24;
    summary.spheres = [...new Set(summary.spheres)];
    summary.rubrics = [...new Set(summary.rubrics)];
    return {
      ...summary,
      errorCount,
      reportPostIds: sharedBatch ? scheduledIds : freshIds,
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
