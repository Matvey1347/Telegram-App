import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiDeploymentConfig } from '../../operations/ai/ai-deployment-config.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramAiPostingAutopilotNotificationService } from './telegram-ai-posting-autopilot-notification.service';
import { AUTOPILOT_LEASE_MS } from './telegram-ai-posting-autopilot-policy';
import {
  coordinatedWindow,
  readCoordinatedAutopilot,
} from './telegram-ai-posting-coordinated-window';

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
  }

  get scope() {
    return this.config
      ? {
          workspaceId: this.config.workspaceId,
          telegramChannelId: { in: this.config.channelIds },
        }
      : undefined;
  }

  private async due(now: Date) {
    if (!this.config) return null;
    const { workspaceId, channelIds } = this.config;
    const current = coordinatedWindow(this.config, now);
    if (current.start > now) return { at: current.start };
    const previous = coordinatedWindow(
      this.config,
      new Date(+current.start - 1),
    );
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
    const index = ids.findIndex(
      (id) => !runs.some((run) => run.id === id && run.completedAt),
    );
    if (index === -1)
      return {
        at: now,
        report: { workspaceId, anchorId: ids[0], runs, end: window.end },
      };
    const channelId = channelIds[index];
    const settings = await this.prisma.telegramAiPostingSettings.findFirst({
      where: { workspaceId, telegramChannelId: channelId },
      select: {
        id: true,
        configurationVersion: true,
        autopilotLeaseExpiresAt: true,
        autopilotEnabled: true,
        mode: true,
        telegramChannel: { select: { isActive: true } },
      },
    });
    const run = runs.find(({ id }) => id === ids[index]);
    return {
      at: new Date(
        Math.max(
          +now,
          +(settings?.autopilotLeaseExpiresAt ?? 0),
          run?.status === 'RETRY' ? +run.startedAt + 5 * 60_000 : 0,
        ),
      ),
      work: { workspaceId, channelId, runId: ids[index], settings, window },
    };
  }

  async nextDueAt() {
    return (await this.due(new Date()))?.at ?? null;
  }

  async processDue() {
    const now = new Date();
    const due = await this.due(now);
    if (!due || due.at > now) return null;
    const totals = { processed: 1, scheduled: 0, generated: 0, failed: 0 };
    if (due.report) {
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
    if (!due.work) return null;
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
      const summary = {
        generated: 0,
        scheduled: 0,
        readyDrafts: 0,
        costs: {},
        coverageDays: 0,
        coveredThrough: null,
        openSlots: null,
        errors: ['CHANNEL_UNAVAILABLE'],
        errorCount: 1,
        scheduleMode: 'NO_SCHEDULE',
        reportPostIds: [],
      };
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
    try {
      const run = await this.prisma.telegramAiPostingAutopilotRun.upsert({
        where: { id: runId },
        create: data,
        update: {},
      });
      if (run.completedAt) {
        await this.prisma.telegramAiPostingSettings.updateMany({
          where: { id: settings.id, workspaceId, autopilotLeaseOwner: owner },
          data: { autopilotLeaseOwner: null, autopilotLeaseExpiresAt: null },
        });
        return null;
      }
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
    } catch {
      await this.prisma.$transaction(async (tx) => {
        const released = await tx.telegramAiPostingSettings.updateMany({
          where: { id: settings.id, workspaceId, autopilotLeaseOwner: owner },
          data: { autopilotLeaseOwner: null, autopilotLeaseExpiresAt: null },
        });
        if (released.count)
          await tx.telegramAiPostingAutopilotRun.updateMany({
            where: { id: runId, completedAt: null },
            data: { status: 'RETRY', startedAt: new Date() },
          });
      });
      return { ...totals, failed: 1 };
    }
  }
}
