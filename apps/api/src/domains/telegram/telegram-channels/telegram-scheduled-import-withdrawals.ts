import type { Prisma } from '@prisma/client';
import type { TelegramScheduledMessage } from '@api/telegram/shared/mtproto/telegram-mtproto-client-types';
import type { PrismaService } from '../../../prisma/prisma.service';

export const missingNativeDuplicateOperation = 'missing-native-duplicate';

export async function withdrawnScheduledMessageIds(
  prisma: Pick<PrismaService, 'telegramManagedPostLegacyWithdrawal'>,
  history: TelegramScheduledMessage[],
  scope: {
    workspaceId: string;
    channelId: string;
    telegramChatId: string;
    telegramUserId: string;
  },
) {
  const journals = await prisma.telegramManagedPostLegacyWithdrawal.findMany({
    where: {
      channelId: scope.channelId,
      channel: { workspaceId: scope.workspaceId },
      AND: [
        {
          evidence: {
            path: ['operatorWithdrawal', 'telegramChatId'],
            equals: scope.telegramChatId,
          },
        },
        {
          OR: [
            {
              evidence: {
                path: ['operatorWithdrawal', 'telegramUserId'],
                equals: scope.telegramUserId,
              },
            },
            {
              evidence: {
                path: ['operation'],
                equals: 'expired-native-duplicate',
              },
            },
            {
              evidence: {
                path: ['operation'],
                equals: missingNativeDuplicateOperation,
              },
            },
          ],
        },
      ],
    },
    select: { evidence: true },
  });
  const datesById = new Map(history.map(({ id, date }) => [id, date]));
  const matchedIds = new Set<string>();
  for (const { evidence } of journals) {
    const original = (
      (evidence as Prisma.JsonObject).operatorWithdrawal as Prisma.JsonObject
    ).original;
    if (!Array.isArray(original)) continue;
    for (const message of original) {
      if (!message || typeof message !== 'object' || Array.isArray(message))
        continue;
      const { id, date } = message;
      if (
        typeof id === 'string' &&
        typeof date === 'string' &&
        datesById.get(id) === date
      )
        matchedIds.add(id);
    }
  }
  return matchedIds;
}
