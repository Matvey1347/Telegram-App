import { nexeloqIconFallback as nxIcon } from '@telegram-system/shared';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramSystemBotHandlerService } from './telegram-system-bot-handler.service';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { sendTelegramCustomEmojiHtml } from '@api/telegram/shared/bot/telegram-custom-emoji-html-send';

@Injectable()
export class TelegramSystemBotNotificationsService {
  private readonly logger = new Logger(
    TelegramSystemBotNotificationsService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly handler: TelegramSystemBotHandlerService,
  ) {}

  async sendToWorkspaceUser(input: {
    workspaceId: string;
    userId: string;
    text: string;
    parseMode?: string;
    publicationState?: 'scheduled' | 'published';
  }) {
    if (input.publicationState) {
      const workspace = await this.prisma.workspace.findUnique({
        where: { id: input.workspaceId },
        select: {
          scheduledConfirmationDestination: true,
          publishedConfirmationDestination: true,
          telegramNotificationChatId: true,
          telegramNotificationUserChatId: true,
        },
      });
      const destination = input.publicationState === 'scheduled'
        ? workspace?.scheduledConfirmationDestination
        : workspace?.publishedConfirmationDestination;
      if (destination === 'DISABLED') return { status: 'DISABLED' as const };
      const chatId = destination === 'TELEGRAM_GROUP'
        ? workspace?.telegramNotificationChatId
        : workspace?.telegramNotificationUserChatId;
      if (!chatId) return { status: 'NOT_CONNECTED' as const };
      return this.sendMessage({ chatId, text: input.text, parseMode: input.parseMode });
    }
    return this.sendToWorkspaceAccount(
      input.workspaceId,
      input.text,
      input.parseMode,
    );
  }

  async sendToWorkspaceAccount(
    workspaceId: string,
    text: string,
    parseMode?: string,
  ) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { telegramNotificationUserChatId: true },
    });
    if (!workspace?.telegramNotificationUserChatId)
      return { status: 'NOT_CONNECTED' as const };
    return this.sendMessage({
      chatId: workspace.telegramNotificationUserChatId,
      text,
      parseMode,
    });
  }

  async sendToWorkspace(workspaceId: string, text: string, parseMode?: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { telegramNotificationChatId: true },
    });
    if (!workspace?.telegramNotificationChatId)
      return { status: 'NOT_CONNECTED' as const };
    return this.sendMessage({
      chatId: workspace.telegramNotificationChatId,
      text,
      parseMode,
    });
  }

  /** Agent reports hold money and clients: the connected group must still be the one the owner chose. */
  async sendToAgentGroup(workspaceId: string, text: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { telegramNotificationChatId: true, agentReportChatId: true },
    });
    const chatId = workspace?.agentReportChatId;
    if (!chatId || chatId !== workspace.telegramNotificationChatId)
      return { status: 'NOT_CONNECTED' as const };
    return this.sendMessage({ chatId, text, parseMode: 'HTML' });
  }

  private async sendMessage(input: {
    chatId: string;
    text: string;
    parseMode?: string;
  }) {
    const send = (text: string) =>
      this.handler.sendSystemMessage({ ...input, text });
    return input.parseMode === 'HTML'
      ? sendTelegramCustomEmojiHtml(input.text, send)
      : send(input.text);
  }

  async notify(input: {
    taskKey: string;
    taskName: string;
    workspaceId: string | null;
    runId: string;
    status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
    resultSummary: string | null;
    durationMs: number;
    errorReason: string | null;
    details?: unknown;
  }) {
    if (!input.workspaceId || input.status !== 'FAILED')
      return { status: 'SKIPPED' as const, sent: 0 };
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: input.workspaceId },
      select: { name: true, telegramNotificationChatId: true },
    });
    if (!workspace?.telegramNotificationChatId)
      return { status: 'NOT_CONNECTED' as const, sent: 0 };
    const seconds = Math.max(0, Math.round(input.durationMs / 1000));
    try {
      const lines = [
        `${nxIcon('urgent')} ${input.taskName}`,
        `Рабочее пространство: ${workspace.name}`,
      ];
      lines.push(
        `Причина: ${sanitizeOperationalError(input.errorReason, 'Задача завершилась с ошибкой')}`,
      );
      lines.push(`Время: ${seconds} сек.`);
      const result = await this.handler.sendTaskNotification({
        chatId: workspace.telegramNotificationChatId,
        text: lines.join('\n'),
      });
      return { status: result.status, sent: result.status === 'SENT' ? 1 : 0 };
    } catch (error) {
      this.logger.warn(
        `System bot notification failed: ${sanitizeOperationalError(error)}`,
      );
      return { status: 'FAILED' as const, sent: 0 };
    }
  }
}
