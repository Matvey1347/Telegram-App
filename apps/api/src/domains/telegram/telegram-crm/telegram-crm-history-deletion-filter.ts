import { Prisma } from '@prisma/client';
import type { CrmMessageBatchInput } from './telegram-crm-message-batch-writer.service';

export async function excludePurgedCrmHistory(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  inputs: CrmMessageBatchInput[],
) {
  if (!inputs.length) return inputs;
  const ids = [
    ...new Set(inputs.map(({ conversation }) => conversation.id)),
  ].sort();
  // The row lock orders this writer against a removal of the chat; `gone`
  // reports a chat removed meanwhile, whose messages must not be written.
  const locked = await tx.$queryRaw<
    Array<{
      id: string;
      through: number | null;
      hiddenBefore?: Date | null;
      gone?: boolean;
    }>
  >(Prisma.sql`
    WITH locked AS (
      SELECT id, "historyDeletedThroughMessageId" AS through, "messagesHiddenBefore" AS "hiddenBefore"
      FROM "TelegramCrmConversation"
      WHERE "workspaceId"=${workspaceId} AND id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE
    )
    SELECT wanted.id, locked.through, locked."hiddenBefore", locked.id IS NULL AS gone
    FROM (VALUES ${Prisma.join(ids.map((id) => Prisma.sql`(CAST(${id} AS TEXT))`))}) AS wanted(id)
    LEFT JOIN locked ON locked.id = wanted.id
  `);
  const rows = new Map((locked ?? []).map((row) => [row.id, row]));
  return inputs.filter(({ conversation, message }) => {
    const row = rows.get(conversation.id);
    if (row?.gone) return false;
    // Telegram dates carry whole seconds: a message of that very second stays.
    if (
      row?.hiddenBefore &&
      message.sentAt.getTime() <
        Math.floor(row.hiddenBefore.getTime() / 1000) * 1000
    )
      return false;
    return message.telegramMessageId > (row?.through ?? 0);
  });
}
