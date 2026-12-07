import type { PrismaService } from '../../../prisma/prisma.service';
import { AI_POSTING_STALE_RUN_MS } from './telegram-ai-posting-progress';

export async function clearTelegramAiPostingHistory(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
) {
  const now = new Date();
  const staleRunCutoff = new Date(now.getTime() - AI_POSTING_STALE_RUN_MS);
  const scope = { workspaceId, telegramChannelId: channelId, historyHiddenAt: null };
  return prisma.$transaction(async (tx) => {
    const legacy = await tx.telegramAiPostingTestRun.deleteMany({
      where: {
        ...scope,
        clientCommandId: null,
        OR: [
          { status: { not: 'RUNNING' } },
          { status: 'RUNNING', updatedAt: { lt: staleRunCutoff } },
        ],
      },
    });
    const hidden = await tx.telegramAiPostingTestRun.updateMany({
      where: { ...scope, clientCommandId: { not: null }, status: { not: 'RUNNING' } },
      data: { historyHiddenAt: now },
    });
    return { deletedCount: legacy.count + hidden.count };
  });
}
