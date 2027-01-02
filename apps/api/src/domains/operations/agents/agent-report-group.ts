import { ConflictException } from '@nestjs/common';
import type { AgentReportGroupView } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';

/** The connected notification group and whether the owner sends agent reports there. */
export async function agentReportGroup(
  prisma: PrismaService,
  workspaceId: string,
): Promise<AgentReportGroupView> {
  const row = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: {
      telegramNotificationChatId: true,
      telegramNotificationChatTitle: true,
      agentReportChatId: true,
      agentReportChatFailedAt: true,
    },
  });
  const chatId = row.telegramNotificationChatId;
  return {
    connected: chatId
      ? { chatId, title: row.telegramNotificationChatTitle }
      : null,
    // The choice belongs to one chat: a group connected later must be chosen again.
    state:
      !chatId || !row.agentReportChatId
        ? 'OFF'
        : row.agentReportChatId === chatId
          ? 'ON'
          : 'CHANGED',
    failedAt: row.agentReportChatFailedAt?.toISOString() ?? null,
  };
}

/** Takes the chat the owner saw, so a group replaced meanwhile is not chosen by mistake. */
export async function chooseAgentReportGroup(
  prisma: PrismaService,
  workspaceId: string,
  chatId: string | null,
) {
  const { count } = await prisma.workspace.updateMany({
    where: {
      id: workspaceId,
      ...(chatId === null ? {} : { telegramNotificationChatId: chatId }),
    },
    data: { agentReportChatId: chatId, agentReportChatFailedAt: null },
  });
  if (!count) throw new ConflictException('AGENT_GROUP_CHANGED');
}
