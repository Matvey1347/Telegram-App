import { readAutopilotRunCosts } from './telegram-ai-posting-autopilot-costs';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiPostingAutopilotNotificationsService } from '../../operations/notifications/ai-posting-autopilot-notifications.service';
import { classifyAutopilotError } from './telegram-ai-posting-autopilot-error';
import { coordinatedCoverage, COORDINATED_TIMEZONE } from './telegram-ai-posting-coordinated-window';
import { publicWebOrigin } from '../../../config/deployment-config';

import {
  autopilotCombinedReportLines,
  autopilotReportLines,
  publicationNotificationChannel,
  publicationNotificationChannelSelect,
  publicationNotificationHtml,
} from '../../operations/notifications/publication-notification-message';

type RunNotificationSummary = {
  coverageDays: number;
  coveredThrough?: string | null;
  openSlots?: number | null;
  firstGapAt?: string | null;
  targetCoverageDays: number;
  criticalDraftThreshold: number;
  readyDrafts: number;
  generated: number;
  errorCount?: number;
  scheduledInWindow: number;
  errors: string[];
  scheduleMode: string;
  scheduled?: number;
  scheduledThrough?: string | null;
  channelTitle?: string;
  timezone?: string;
  costs?: Record<string, string>;
  unknownCosts?: number;
  costBreakdown?: Awaited<ReturnType<typeof readAutopilotRunCosts>>['costBreakdown'];
  spheres?: string[];
  rubrics?: string[];
};

@Injectable()
export class TelegramAiPostingAutopilotNotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async emitRunSummary(
    workspaceId: string,
    channelId: string,
    runId: string,
    result: RunNotificationSummary,
  ) {
    const service = await this.moduleRef.resolve(
      AiPostingAutopilotNotificationsService,
      undefined,
      { strict: false },
    );
    try {
      const costs = Object.values(result.costs ?? {});
      const total = costs.reduce(
        (sum, cost) => sum.plus(cost),
        new Prisma.Decimal(0),
      );
      const channel = await this.reportChannel(
        workspaceId,
        channelId,
        result.channelTitle,
      );
      const lines = autopilotReportLines(
        channel,
        {
          generated: result.generated,
          scheduled: result.scheduled ?? 0,
          scheduleMode: result.scheduleMode,
          coverageDays: result.coverageDays,
          readyDrafts: result.readyDrafts,
          errorCount: result.errorCount ?? result.errors.length,
          totalCost:
            costs.length || (result.costBreakdown && !result.unknownCosts)
              ? total.toString()
              : null,
          unknownCosts: result.unknownCosts,
          costBreakdown: result.costBreakdown,
        },
        this.postsHref(channelId, runId),
      );
      await service.notify({
        workspaceId,
        channelId,
        runId,
        event: 'WEEKLY_REPORT',
        destination: await this.destination(
          workspaceId,
          result.errors.length > 0,
        ),
        ...(result.errors.length ? { priority: 'HIGH' as const } : {}),
        title: channel.title,
        body: lines
          .slice(1)
          .map(({ text }) => text)
          .join('\n'),
        metadata: {
          coverageDays: result.coverageDays,
          readyDrafts: result.readyDrafts,
          scheduled: result.scheduled ?? 0,
          scheduleMode: result.scheduleMode,
          telegramHtml: publicationNotificationHtml(lines),
        },
      });
    } catch (error) {
      await this.recordNotificationFailure(
        runId,
        classifyAutopilotError(error),
      );
    }
  }

  /** One Telegram report per workspace tick instead of one per channel. */
  async emitCombinedRunSummary(
    workspaceId: string,
    items: { channelId: string; runId: string; result: RunNotificationSummary }[],
  ) {
    if (items.length < 2) {
      for (const { channelId, runId, result } of items)
        await this.emitRunSummary(workspaceId, channelId, runId, result);
      return;
    }
    const service = await this.moduleRef.resolve(
      AiPostingAutopilotNotificationsService,
      undefined,
      { strict: false },
    );
    const failed = items.some(({ result }) => result.errors.length > 0);
    try {
      const rows = await Promise.all(
        items.map(async ({ channelId, runId, result }) => {
          const costs = Object.values(result.costs ?? {});
          const total = costs.reduce((sum, cost) => sum.plus(cost), new Prisma.Decimal(0));
          return {
            channel: await this.reportChannel(workspaceId, channelId, result.channelTitle),
            postsHref: this.postsHref(channelId, runId),
            metrics: {
              generated: result.generated,
              scheduled: result.scheduled ?? 0,
              scheduleMode: result.scheduleMode,
              coverageDays: result.coverageDays,
              readyDrafts: result.readyDrafts,
              errorCount: result.errorCount ?? result.errors.length,
              totalCost: costs.length || (result.costBreakdown && !result.unknownCosts) ? total.toString() : null,
              unknownCosts: result.unknownCosts,
              costBreakdown: result.costBreakdown,
            },
          };
        }),
      );
      const lines = autopilotCombinedReportLines(rows);
      await service.notify({
        workspaceId,
        channelId: items[0].channelId,
        runId: items[0].runId,
        event: 'WEEKLY_REPORT',
        destination: await this.destination(workspaceId, failed),
        ...(failed ? { priority: 'HIGH' as const } : {}),
        title: lines[0].text,
        body: lines.slice(1).map(({ text }) => text).join('\n'),
        metadata: { channels: rows.length, telegramHtml: publicationNotificationHtml(lines) },
      });
    } catch (error) {
      await this.recordNotificationFailure(items[0].runId, classifyAutopilotError(error));
    }
  }

  async queueCoordinatedSummary(
    workspaceId: string,
    anchorId: string,
    queuedStage: string,
    end: Date,
    items: { channelId: string; runId: string; result: RunNotificationSummary }[],
  ) {
    const kyivTime = new Intl.DateTimeFormat('uk-UA', {
      timeZone: COORDINATED_TIMEZONE, dateStyle: 'short', timeStyle: 'short',
    });
    const rows = await Promise.all(items.map(async ({ channelId, runId, result }) => ({
      channel: await this.reportChannel(workspaceId, channelId, result.channelTitle),
      postsHref: this.postsHref(channelId, runId),
      metrics: {
        generated: result.generated, scheduled: result.scheduled ?? 0,
        scheduleMode: result.scheduleMode, coverageDays: result.coverageDays,
        coveredThrough: result.coveredThrough ?? null, openSlots: result.openSlots ?? null,
        firstGapLocal: result.firstGapAt ? kyivTime.format(new Date(result.firstGapAt)) : undefined,
        readyDrafts: result.readyDrafts, errorCount: result.errorCount ?? result.errors.length,
        totalCost: '0',
      },
    })));
    const lines = autopilotCombinedReportLines(rows, coordinatedCoverage(end));
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.telegramAiPostingAutopilotRun.updateMany({
        where: { id: anchorId, workspaceId, completedAt: { not: null },
          OR: [{ currentStage: null }, { currentStage: { not: queuedStage } }] },
        data: { currentStage: queuedStage },
      });
      if (!claimed.count) return;
      const member = await tx.workspaceMember.findFirst({
        where: { workspaceId, OR: [{ role: 'owner' }, { roleDefinition: { systemKey: 'OWNER' } }] },
        orderBy: { id: 'asc' }, select: { id: true },
      });
      if (!member) {
        await tx.telegramAiPostingAutopilotStage.create({ data: {
          runId: anchorId, stage: 'NOTIFICATIONS', status: 'FAILED',
          errorType: 'NOTIFICATION_RECIPIENT_UNAVAILABLE', completedAt: new Date(),
        } });
        return;
      }
      const anchor = items.find(({ runId }) => runId === anchorId)!;
      await tx.telegramAiPostingNotificationDelivery.create({ data: {
        workspaceId, channelId: anchor.channelId, memberId: member.id, runId: anchorId,
        eventKey: 'COORDINATED_REPORT', transport: 'TELEGRAM_GROUP',
        telegramMessage: publicationNotificationHtml(lines),
        telegramParseMode: 'HTML', nextAttemptAt: new Date(),
      } });
    });
  }

  async emitRunFailure(
    workspaceId: string,
    channelId: string,
    runId: string,
    errorType: string,
  ) {
    const service = await this.moduleRef.resolve(
      AiPostingAutopilotNotificationsService,
      undefined,
      { strict: false },
    );
    const event =
      errorType.includes('BUDGET') ||
      errorType.includes('AI_API') ||
      errorType.includes('QUOTA')
        ? 'AI_API_OR_BUDGET_FAILURE'
        : errorType.includes('IMAGE')
          ? 'GENERATION_OR_IMAGE_FAILURE'
          : 'PLANNING_OR_PUBLICATION_FAILURE';
    const channel = await this.reportChannel(workspaceId, channelId);
    const receipt = await readAutopilotRunCosts(this.prisma, workspaceId, channelId, runId).catch(() => null);
    const costs = Object.values(receipt?.costs ?? {});
    const totalCost =
      costs.length || (receipt && !receipt.unknownCosts)
        ? costs.reduce((sum, cost) => sum.plus(cost), new Prisma.Decimal(0)).toString()
        : null;
    const lines = autopilotReportLines(channel, {
      generated: 0, scheduled: 0, coverageDays: null, readyDrafts: 0, errorCount: 1,
      totalCost, unknownCosts: receipt?.unknownCosts, costBreakdown: receipt?.costBreakdown,
    }, this.postsHref(channelId, runId));
    await service.notify({
      workspaceId,
      channelId,
      runId,
      event,
      destination: await this.destination(workspaceId, true),
      title: channel.title,
      body: lines.slice(1).map(({ text }) => text).join('\n'),
      metadata: {
        errorType,
        telegramHtml: publicationNotificationHtml(lines),
      },
      priority: 'HIGH',
    });
  }

  private async destination(workspaceId: string, failure: boolean) {
    const settings = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: {
        autopilotNotificationDestination: true,
        autopilotErrorNotificationDestination: true,
      },
    });
    return failure
      ? settings.autopilotErrorNotificationDestination
      : settings.autopilotNotificationDestination;
  }

  /** Browser link scoped to the report's run; none when the public web origin is unknown. */
  private postsHref(channelId: string, runId: string) {
    const origin = publicWebOrigin();
    // Telegram readers follow this link: plain HTTP only for a local address, HTTPS everywhere else.
    const safe = origin && (origin.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(origin));
    return safe && origin ? `${origin}/telegram-posts/${encodeURIComponent(channelId)}/ai-posting?autopilotRunId=${encodeURIComponent(runId)}` : undefined;
  }

  private async reportChannel(
    workspaceId: string,
    id: string,
    fallback = 'Канал',
  ) {
    const row = await this.prisma.telegramChannel.findFirst({
      where: { workspaceId, id },
      select: publicationNotificationChannelSelect,
    });
    return publicationNotificationChannel(row ?? { id, title: fallback });
  }

  private async recordNotificationFailure(runId: string, errorType: string) {
    try {
      await this.prisma.telegramAiPostingAutopilotStage.create({
        data: {
          runId,
          stage: 'NOTIFICATIONS',
          status: 'FAILED',
          attempt: 1,
          completedAt: new Date(),
          errorType,
          errorMessage: errorType,
        },
      });
    } catch {
      // Keep the channel worker moving even if audit persistence is unavailable.
    }
  }
}
