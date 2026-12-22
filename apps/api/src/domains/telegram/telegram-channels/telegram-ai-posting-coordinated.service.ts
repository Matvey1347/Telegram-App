import {
  forwardRef,
  HttpException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiDeploymentConfig } from '../../operations/ai/ai-deployment-config.service';
import { classifyAutopilotError } from './telegram-ai-posting-autopilot-error';
import {
  COORDINATED_SLOT_INTENT,
  TelegramAiPostingAutopilotChannelService,
} from './telegram-ai-posting-autopilot-channel.service';
import { TelegramAiPostingAutopilotNotificationService } from './telegram-ai-posting-autopilot-notification.service';
import { AUTOPILOT_LEASE_MS } from './telegram-ai-posting-autopilot-policy';
import {
  coordinatedWindow,
  readCoordinatedAutopilot,
} from './telegram-ai-posting-coordinated-window';

const MAX_CHANNEL_ATTEMPTS = 3;
const CHANNEL_RETRY_MS = 5 * 60_000;

function coordinatedRetryAt(startedAt: Date) {
  return +startedAt + CHANNEL_RETRY_MS;
}

function isTransientChannelFailure(error: unknown) {
  if (error instanceof HttpException)
    return [502, 503, 504].includes(error.getStatus());
  const code = error instanceof Error && 'code' in error ? error.code : null;
  return (
    typeof code === 'string' &&
    [
      'P1001',
      'P1002',
      'P1017',
      'P2024',
      'P2034',
      'ECONNRESET',
      'ETIMEDOUT',
    ].includes(code)
  );
}

function channelFailureSummary(error: string, reportPostIds: string[] = []) {
  return {
    generated: 0,
    scheduled: reportPostIds.length,
    readyDrafts: 0,
    costs: {},
    coverageDays: 0,
    coveredThrough: null,
    openSlots: null,
    errors: [error],
    errorCount: 1,
    scheduleMode: 'NO_SCHEDULE',
    reportPostIds,
  };
}

const REPORTED = 'COORDINATED_REPORT_QUEUED';
type Summary = Awaited<
  ReturnType<TelegramAiPostingAutopilotChannelService['run']>
>;

@Injectable()
export class TelegramAiPostingCoordinatedService {
  private readonly config: ReturnType<typeof readCoordinatedAutopilot>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    @Inject(forwardRef(() => TelegramAiPostingAutopilotNotificationService))
    private readonly notifications: TelegramAiPostingAutopilotNotificationService,
    deployment: AiDeploymentConfig,
  ) {
    this.config = readCoordinatedAutopilot(deployment.coordinatedAutopilot);
    if (deployment.coordinatedAutopilot && !this.config.dates)
      Logger.warn(
        'Invalid coordinated Autopilot configuration',
        TelegramAiPostingCoordinatedService.name,
      );
  }

  get forceStockOnly() {
    return this.config.forceStockOnly;
  }

  get scope() {
    const scope = this.config.scope;
    return scope
      ? {
          workspaceId: scope.workspaceId,
          telegramChannelId: { in: scope.channelIds },
        }
      : undefined;
  }

  private async due(now: Date) {
    const { scope, dates } = this.config;
    if (!scope || !dates) return null;
    const { workspaceId, channelIds } = scope;
    const current = coordinatedWindow(dates, now);
    if (current.start > now) return { at: current.start };
    const previous = coordinatedWindow(dates, new Date(+current.start - 1));
    const runIds = (end: Date) =>
      channelIds.map(
        (channelId) =>
          'coordinated-' +
          createHash('sha256')
            .update(JSON.stringify([workspaceId, channelId, end.toISOString()]))
            .digest('hex'),
      );
    const currentIds = runIds(current.end);
    const previousIds =
      +previous.start < +current.start ? runIds(previous.end) : [];
    const recent = await this.prisma.telegramAiPostingAutopilotRun.findMany({
      where: { workspaceId, id: { in: [...currentIds, ...previousIds] } },
    });
    const resumePrevious =
      recent.some((run) => previousIds.includes(run.id)) &&
      !recent.some(
        (run) => run.id === previousIds[0] && run.currentStage === REPORTED,
      );
    const [window, ids] = resumePrevious
      ? [previous, previousIds]
      : [current, currentIds];
    const runs = recent.filter((run) => ids.includes(run.id));
    if (runs.some((run) => run.id === ids[0] && run.currentStage === REPORTED))
      return { at: window.nextStart };
    const pending = ids.flatMap((runId, index) => {
      const run = runs.find(({ id }) => id === runId);
      return run?.completedAt
        ? []
        : [{ runId, run, channelId: channelIds[index] }];
    });
    if (!pending.length)
      return {
        at: now,
        report: { workspaceId, anchorId: ids[0], runs, end: window.end },
      };

    const settingsRows = await this.prisma.telegramAiPostingSettings.findMany({
      where: {
        workspaceId,
        telegramChannelId: { in: pending.map(({ channelId }) => channelId) },
      },
      select: {
        id: true,
        configurationVersion: true,
        autopilotLeaseExpiresAt: true,
        telegramChannelId: true,
        autopilotEnabled: true,
        mode: true,
        telegramChannel: { select: { isActive: true } },
      },
    });
    return pending
      .map(({ runId, run, channelId }) => {
        const settings = settingsRows.find(
          ({ telegramChannelId }) => telegramChannelId === channelId,
        );
        const at = new Date(
          Math.max(
            +now,
            +(settings?.autopilotLeaseExpiresAt ?? 0),
            run?.status === 'RETRY' ? coordinatedRetryAt(run.startedAt) : 0,
          ),
        );
        return {
          at,
          work: { workspaceId, channelId, runId, settings, window },
        };
      })
      .sort((left, right) => +left.at - +right.at)[0];
  }

  async nextDueAt() {
    return (await this.due(new Date()))?.at ?? null;
  }

  async processDue() {
    const now = new Date();
    const due = await this.due(now);
    if (!due || due.at > now) return null;
    const totals = { processed: 1, scheduled: 0, generated: 0, failed: 0 };
    if ('report' in due && due.report) {
      const { workspaceId, anchorId, runs, end } = due.report;
      await this.notifications.queueCoordinatedSummary(
        workspaceId,
        anchorId,
        REPORTED,
        end,
        runs
          .sort((a, b) =>
            a.telegramChannelId.localeCompare(b.telegramChannelId),
          )
          .map((run) => ({
            channelId: run.telegramChannelId,
            runId: run.id,
            result: run.summary as unknown as Summary,
          })),
      );
      return totals;
    }
    if (!('work' in due) || !due.work) return null;
    const { workspaceId, channelId, runId, settings, window } = due.work;
    const owner = randomUUID();
    const data = {
      id: runId,
      workspaceId,
      telegramChannelId: channelId,
      settingsVersion: settings?.configurationVersion ?? 0,
      trigger: 'COORDINATED',
      status: 'RUNNING',
    };
    if (
      !settings?.autopilotEnabled ||
      settings.mode !== 'AUTOPILOT' ||
      !settings.telegramChannel.isActive
    ) {
      const summary = channelFailureSummary('CHANNEL_UNAVAILABLE');
      await this.prisma.telegramAiPostingAutopilotRun.upsert({
        where: { id: runId },
        create: { ...data, status: 'FAILED', summary, completedAt: now },
        update: {},
      });
      await this.prisma.telegramAiPostingAutopilotRun.updateMany({
        where: { id: runId, completedAt: null },
        data: { status: 'FAILED', summary, completedAt: now },
      });
      return { ...totals, failed: 1 };
    }
    const claim = await this.prisma.telegramAiPostingSettings.updateMany({
      where: {
        id: settings.id,
        workspaceId,
        autopilotEnabled: true,
        mode: 'AUTOPILOT',
        OR: [
          { autopilotLeaseExpiresAt: null },
          { autopilotLeaseExpiresAt: { lte: now } },
        ],
      },
      data: {
        autopilotLeaseOwner: owner,
        autopilotLeaseExpiresAt: new Date(+now + AUTOPILOT_LEASE_MS),
      },
    });
    if (!claim.count) return null;
    let attempts = 0;
    try {
      const run = await this.prisma.telegramAiPostingAutopilotRun.upsert({
        where: { id: runId },
        create: { ...data, attempts: 0 },
        update: {},
      });
      if (
        run.completedAt ||
        (run.status === 'RETRY' && coordinatedRetryAt(run.startedAt) > +now)
      ) {
        await this.prisma.telegramAiPostingSettings.updateMany({
          where: { id: settings.id, workspaceId, autopilotLeaseOwner: owner },
          data: { autopilotLeaseOwner: null, autopilotLeaseExpiresAt: null },
        });
        return null;
      }
      attempts = run.attempts;
      if (attempts >= MAX_CHANNEL_ATTEMPTS)
        throw new Error('COORDINATED_CHANNEL_ATTEMPTS_EXHAUSTED');
      await this.prisma.telegramAiPostingAutopilotRun.update({
        where: { id: runId },
        data: { status: 'RUNNING', attempts: { increment: 1 }, startedAt: now },
      });
      attempts++;
      const contextId = ContextIdFactory.create();
      this.moduleRef.registerRequestByContextId(
        { headers: { 'x-workspace-id': workspaceId } },
        contextId,
      );
      const channel = await this.moduleRef.resolve(
        TelegramAiPostingAutopilotChannelService,
        contextId,
        { strict: false },
      );
      const result = await channel.run(
        workspaceId,
        channelId,
        runId,
        owner,
        window,
      );
      await this.prisma.$transaction(async (tx) => {
        const released = await tx.telegramAiPostingSettings.updateMany({
          where: {
            id: settings.id,
            workspaceId,
            autopilotLeaseOwner: owner,
            autopilotLeaseExpiresAt: { gt: new Date() },
          },
          data: {
            autopilotLeaseOwner: null,
            autopilotLeaseExpiresAt: null,
            autopilotNextRunAt: window.nextStart,
            autopilotLastRunAt: new Date(),
            autopilotLastStatus: result.status,
            autopilotLastSummary: result,
            autopilotLastError: result.errors.join('; ').slice(0, 1000) || null,
            autopilotRetryOfRunId: null,
          },
        });
        if (!released.count) throw new Error('AI_POSTING_AUTOPILOT_LEASE_LOST');
        await tx.telegramAiPostingAutopilotRun.update({
          where: { id: runId },
          data: {
            status: result.status,
            completedAt: new Date(),
            summary: result,
          },
        });
      });
      return {
        ...totals,
        scheduled: result.scheduled,
        failed: result.errors.length ? 1 : 0,
      };
    } catch (error) {
      const retry =
        attempts < MAX_CHANNEL_ATTEMPTS && isTransientChannelFailure(error);
      const summary = retry
        ? undefined
        : await this.failedChannelSummary(
            workspaceId,
            channelId,
            runId,
            classifyAutopilotError(error),
          );
      await this.prisma.$transaction(async (tx) => {
        const released = await tx.telegramAiPostingSettings.updateMany({
          where: { id: settings.id, workspaceId, autopilotLeaseOwner: owner },
          data: { autopilotLeaseOwner: null, autopilotLeaseExpiresAt: null },
        });
        if (released.count)
          await tx.telegramAiPostingAutopilotRun.updateMany({
            where: { id: runId, completedAt: null },
            data: retry
              ? { status: 'RETRY', startedAt: new Date() }
              : { status: 'FAILED', completedAt: new Date(), summary },
          });
      });
      return { ...totals, failed: 1 };
    }
  }

  private async failedChannelSummary(
    workspaceId: string,
    channelId: string,
    runId: string,
    error: string,
  ) {
    const intents = await this.prisma.telegramAiPostingAutopilotStage.findMany({
      where: { runId, stage: COORDINATED_SLOT_INTENT },
      select: { postId: true, metadata: true },
    });
    const postIds = [
      ...new Set(intents.flatMap(({ postId }) => (postId ? [postId] : []))),
    ];
    const accepted = postIds.length
      ? await this.prisma.telegramManagedPost.findMany({
          where: {
            workspaceId,
            telegramChannelId: channelId,
            id: { in: postIds },
            status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] },
          },
          select: { id: true, scheduledAt: true },
        })
      : [];
    const confirmed = accepted.filter(
      ({ id, scheduledAt }) =>
        scheduledAt &&
        intents.some(
          ({ postId, metadata }) =>
            postId === id && metadata === scheduledAt.toISOString(),
        ),
    );
    return channelFailureSummary(
      error,
      confirmed.map(({ id }) => id),
    );
  }
}
