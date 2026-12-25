import { CRM_PRIORITY_STATUSES } from '@telegram-system/shared';
import { Prisma } from '@prisma/client';
import type { TelegramCrmScheduleUpdate } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';

export async function applyCrmTelegramScheduleUpdate(
  tx: Prisma.TransactionClient,
  scope: { workspaceId: string; accountId: string },
  conversation: { id: string; contactId: string | null },
  update: TelegramCrmScheduleUpdate,
) {
  const where = Prisma.sql`"workspaceId" = ${scope.workspaceId}
    AND "mtprotoAccountId" = ${scope.accountId} AND "id" = ${conversation.id}`;

  if (update.type === 'schedule.added') {
    return tx.$executeRaw(Prisma.sql`
      UPDATE "TelegramCrmConversation"
      SET "scheduledTelegramMessageIds" = array_append("scheduledTelegramMessageIds", ${update.scheduledId}::int),
          "scheduledTelegramRevision" = "scheduledTelegramRevision" + 1
      WHERE ${where} AND NOT ${update.scheduledId}::int = ANY("scheduledTelegramMessageIds")
    `);
  }

  if (!update.scheduledIds.length) return 0;
  const scheduled = Prisma.sql`ARRAY[${Prisma.join(update.scheduledIds)}]::int[]`;
  const sent = update.sentIds.length
    ? Prisma.sql`ARRAY[${Prisma.join(update.sentIds)}]::int[]`
    : Prisma.sql`ARRAY[]::int[]`;
  const [result] = await tx.$queryRaw<Array<{ sent: boolean }>>(Prisma.sql`
    WITH previous AS (
      SELECT "id", "scheduledTelegramMessageIds" FROM "TelegramCrmConversation"
      WHERE ${where} AND "scheduledTelegramMessageIds" && ${scheduled}
      FOR UPDATE
    )
    UPDATE "TelegramCrmConversation" c
    SET "scheduledTelegramRevision" = c."scheduledTelegramRevision" + 1, "scheduledTelegramMessageIds" = ARRAY(
      SELECT scheduled_id FROM unnest(previous."scheduledTelegramMessageIds") AS scheduled_id
      WHERE NOT scheduled_id = ANY(${scheduled})
    )
    FROM previous WHERE c."id" = previous."id"
    RETURNING previous."scheduledTelegramMessageIds" && ${sent} AS sent
  `);
  if (result?.sent && conversation.contactId) {
    await tx.telegramAdvertiser.updateMany({
      where: {
        id: conversation.contactId,
        workspaceId: scope.workspaceId,
        OR: [
          { manualSalesStatus: null },
          { manualSalesStatus: { notIn: ['CLOSED', 'DO_NOT_CONTACT', ...CRM_PRIORITY_STATUSES] } },
        ],
      },
      data: { manualSalesStatus: 'INTERESTED', salesStatusChangedAt: new Date() },
    });
  }
  return result ? 1 : 0;
}
