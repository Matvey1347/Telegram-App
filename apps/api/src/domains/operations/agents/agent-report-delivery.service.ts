import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { AgentReport } from '@telegram-system/shared';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { publicWebOrigin } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramSystemBotNotificationsService } from '../../telegram/telegram-system-bot/telegram-system-bot-notifications.service';
import type { AgentDefinition } from './agent-registry';
import { agentReportGroup } from './agent-report-group';
import { agentReportMessages } from './agent-report-html';

/**
 * Sends finished reports to the group the owner chose for agents, otherwise where the
 * workspace already receives its autopilot reports. Every registered agent uses it.
 */
@Injectable()
export class AgentReportDelivery {
  private readonly logger = new Logger(AgentReportDelivery.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async deliver(definition: AgentDefinition, workspaceId: string) {
    const runs = await this.prisma.agentRun.findMany({
      where: {
        workspaceId,
        agentKey: definition.key,
        dryRun: false,
        reportedAt: null,
        status: { in: ['SUCCEEDED', 'FAILED'] },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: { id: true, title: true, status: true, report: true },
    });
    if (!runs.length) return;
    const mark = (ids: string[], reportedAt: Date | null) =>
      this.prisma.agentRun.updateMany({
        where: { id: { in: ids } },
        data: { reportedAt },
      });
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { autopilotNotificationDestination: true },
    });
    const chosen = workspace.autopilotNotificationDestination;
    const group =
      (await agentReportGroup(this.prisma, workspaceId)).state === 'ON';
    // Money and clients go to a group only when the owner chose that very group for agents.
    const destination =
      definition.ownerOnly && chosen !== 'IN_APP' ? 'TELEGRAM_PRIVATE' : chosen;
    if (!group && destination === 'IN_APP') {
      await mark(
        runs.map(({ id }) => id),
        new Date(),
      );
      return;
    }
    const origin = publicWebOrigin();
    const messages = agentReportMessages(
      definition.name,
      runs.map((run) => ({
        id: run.id,
        title: run.title || definition.name,
        failed: run.status === 'FAILED',
        report: run.report as AgentReport | null,
      })),
      origin?.startsWith('https://') ? `${origin}/ai/agents` : undefined,
    );
    const bot = await this.moduleRef.resolve(
      TelegramSystemBotNotificationsService,
      undefined,
      { strict: false },
    );
    for (const { text, runIds } of messages) {
      // Claimed before sending: a lost answer must not send the same report twice.
      const claimed = await this.prisma.agentRun.updateMany({
        where: { id: { in: runIds }, reportedAt: null },
        data: { reportedAt: new Date() },
      });
      if (claimed.count !== runIds.length) return;
      try {
        const result = group
          ? await this.sendToGroup(bot, workspaceId, text)
          : destination === 'TELEGRAM_PRIVATE'
            ? await bot.sendToWorkspaceAccount(workspaceId, text, 'HTML')
            : await bot.sendToWorkspace(workspaceId, text, 'HTML');
        // The chat is not connected; the report stays on the page.
        if (result.status !== 'SENT')
          this.logger.warn(`Agent report not sent: ${result.status}`);
      } catch (error) {
        this.logger.warn('Agent report not sent: TELEGRAM_ERROR');
        // Telegram answered with a refusal, so this message was not delivered: try next time.
        if (error instanceof TelegramBotApiError) {
          await mark(runIds, null);
          return;
        }
      }
    }
  }

  /** A message the group did not take goes to the personal chat, and the page shows the failure. */
  private async sendToGroup(
    bot: TelegramSystemBotNotificationsService,
    workspaceId: string,
    text: string,
  ) {
    let failure: unknown;
    try {
      const result = await bot.sendToAgentGroup(workspaceId, text);
      if (result.status === 'SENT') {
        await this.prisma.workspace.updateMany({
          where: { id: workspaceId, agentReportChatFailedAt: { not: null } },
          data: { agentReportChatFailedAt: null },
        });
        return result;
      }
    } catch (error) {
      failure = error;
      this.logger.warn('Agent report not sent to the group');
      await this.prisma.workspace.updateMany({
        where: { id: workspaceId, agentReportChatId: { not: null } },
        data: { agentReportChatFailedAt: new Date() },
      });
    }
    try {
      const personal = await bot.sendToWorkspaceAccount(
        workspaceId,
        text,
        'HTML',
      );
      if (personal.status === 'SENT' || !failure) return personal;
    } catch (error) {
      // The report may be sent again only when both chats refused it for certain.
      if (!failure || failure instanceof TelegramBotApiError) throw error;
    }
    throw failure as Error;
  }
}
