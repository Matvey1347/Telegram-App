import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiPostingAutopilotNotificationsService } from '../../operations/notifications/ai-posting-autopilot-notifications.service';
import {
  manualGenerationReportLines,
  publicationNotificationChannel,
  publicationNotificationChannelSelect,
  publicationNotificationHtml,
} from '../../operations/notifications/publication-notification-message';
import { classifyAutopilotError } from './telegram-ai-posting-autopilot-error';
import { telegramAiPostingGenerationErrorCode } from './telegram-ai-posting-generation-outcome';
import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';
import { TelegramAiPostingRunStopped } from './telegram-ai-posting-progress';

/** Runs an ordered batch after the HTTP response and reports the result where autopilot reports go. */
@Injectable()
export class TelegramAiPostingBackgroundRunService {
  private readonly logger = new Logger(
    TelegramAiPostingBackgroundRunService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly generator: TelegramAiPostingGeneratorService,
    private readonly moduleRef: ModuleRef,
  ) {}

  start(userId: string, channelId: string, count: number) {
    return new Promise<{ runId: string }>((resolve, reject) => {
      let accepted: string | undefined;
      this.generator
        .generate(
          userId,
          channelId,
          count,
          'MANUAL',
          undefined,
          undefined,
          undefined,
          undefined,
          (runId) => {
            accepted = runId;
            resolve({ runId });
          },
        )
        .then(
          ({ generated, failures }) =>
            this.report(
              channelId,
              accepted,
              count,
              generated.length,
              failures.map(({ code }) =>
                classifyAutopilotError(new Error(code)),
              ),
            ),
          (error: unknown) => {
            reject(error);
            // Stopped by a person, or an already running batch was returned: that run reports itself.
            if (error instanceof TelegramAiPostingRunStopped) return;
            return this.report(channelId, accepted, count, 0, [
              classifyAutopilotError(
                new Error(telegramAiPostingGenerationErrorCode(error)),
              ),
            ]);
          },
        )
        .catch((error: unknown) =>
          this.logger.warn(
            `Manual generation report failed: ${sanitizeOperationalError(error)}`,
          ),
        );
    });
  }

  private async report(
    channelId: string,
    runId: string | undefined,
    requested: number,
    generated: number,
    errorCodes: string[],
  ) {
    if (!runId) return;
    const run = await this.prisma.telegramAiPostingTestRun.findUnique({
      where: { id: runId },
      select: {
        status: true,
        workspaceId: true,
        workspace: {
          select: {
            autopilotNotificationDestination: true,
            autopilotErrorNotificationDestination: true,
          },
        },
        telegramChannel: { select: publicationNotificationChannelSelect },
      },
    });
    // A person can stop the batch while the last request is in flight.
    if (!run || !['COMPLETED', 'PARTIAL', 'FAILED'].includes(run.status))
      return;
    const spend = await this.prisma.aiOperation.aggregate({
      where: { workspaceId: run.workspaceId, aiPostingTestRunId: runId },
      _sum: { actualCost: true },
    });
    const unknownCosts = await this.prisma.aiOperation.count({
      where: {
        workspaceId: run.workspaceId,
        aiPostingTestRunId: runId,
        provider: { not: 'chatgpt' },
        actualCost: null,
        pricingStatus: { in: ['UNKNOWN', 'UNPRICED'] },
      },
    });
    const subscription = await this.prisma.aiOperation.groupBy({
      by: ['status'],
      where: { workspaceId: run.workspaceId, aiPostingTestRunId: runId, provider: 'chatgpt' },
      _sum: { actualCost: true },
      _count: { _all: true },
    });
    const lines = manualGenerationReportLines(
      publicationNotificationChannel(run.telegramChannel),
      {
        requested,
        generated,
        errorCodes,
        unknownCosts,
        subscription: {
          cost: subscription.reduce((sum, row) => sum.plus(row._sum.actualCost ?? 0), new Prisma.Decimal(0)).toString(),
          requests: subscription.reduce((sum, row) => sum + row._count._all, 0),
          failed: subscription.find(({ status }) => status === 'FAILED')?._count._all ?? 0,
        },
        totalCost: (spend._sum.actualCost ?? new Prisma.Decimal(0)).toString(),
      },
    );
    const notifications = await this.moduleRef.resolve(
      AiPostingAutopilotNotificationsService,
      undefined,
      { strict: false },
    );
    await notifications.reportManualRun({
      workspaceId: run.workspaceId,
      channelId,
      runId,
      destination: errorCodes.length
        ? run.workspace.autopilotErrorNotificationDestination
        : run.workspace.autopilotNotificationDestination,
      title: lines[0].text,
      body: lines
        .slice(1)
        .map(({ text }) => text)
        .join('\n'),
      html: publicationNotificationHtml(lines),
    });
  }
}
