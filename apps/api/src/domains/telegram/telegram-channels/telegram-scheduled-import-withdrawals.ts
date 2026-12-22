import type { Prisma } from '@prisma/client';
import type { TelegramScheduledMessage } from '@api/telegram/shared/mtproto/telegram-mtproto-client-types';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';

export const missingNativeDuplicateOperation = 'missing-native-duplicate';

/**
 * Serializes an import of these scheduled IDs with their retirement. The key has
 * no sender: another account can observe, and import, the same scheduled ID.
 * Take it before any row lock, then reread the journal.
 */
export async function lockScheduledMessages(
  tx: Prisma.TransactionClient,
  channelId: string,
  messageIds: string[],
) {
  for (const id of [...new Set(messageIds)].sort())
    await acquirePostgresTransactionLock(
      tx,
      JSON.stringify(['scheduled-message', channelId, id]),
    );
}

export async function withdrawnScheduledMessageIds(
  prisma: Pick<Prisma.TransactionClient, 'telegramManagedPostLegacyWithdrawal'>,
  history: Pick<TelegramScheduledMessage, 'id' | 'date'>[],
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
