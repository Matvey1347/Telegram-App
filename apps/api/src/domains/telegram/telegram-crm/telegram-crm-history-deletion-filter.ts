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
  const locked = await tx.$queryRaw<
    Array<{ id: string; through: number | null }>
  >(Prisma.sql`
    SELECT id, "historyDeletedThroughMessageId" AS through FROM "TelegramCrmConversation"
    WHERE "workspaceId"=${workspaceId} AND id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE
  `);
  const cutoffs = new Map(
    (locked ?? []).map(({ id, through }) => [id, through ?? 0]),
  );
  return inputs.filter(
    ({ conversation, message }) =>
      message.telegramMessageId > (cutoffs.get(conversation.id) ?? 0),
  );
}
