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
    const [result] = await tx.$queryRaw<Array<{ changed: boolean }>>(Prisma.sql`
      WITH previous AS (
        SELECT "id", "scheduledTelegramMessageIds" FROM "TelegramCrmConversation"
        WHERE ${where} FOR UPDATE
      )
      UPDATE "TelegramCrmConversation" c
      SET "scheduledTelegramMessageIds" = CASE
        WHEN ${update.scheduledId}::int = ANY(previous."scheduledTelegramMessageIds")
        THEN previous."scheduledTelegramMessageIds"
        ELSE array_append(previous."scheduledTelegramMessageIds", ${update.scheduledId}::int) END,
          "scheduledTelegramRevision" = c."scheduledTelegramRevision" + 1
      FROM previous WHERE c."id" = previous."id"
      RETURNING NOT ${update.scheduledId}::int = ANY(previous."scheduledTelegramMessageIds") AS changed
    `);
    return result?.changed ? 1 : 0;
  }

  if (!update.scheduledIds.length) return 0;
  const scheduled = Prisma.sql`ARRAY[${Prisma.join(update.scheduledIds)}]::int[]`;
  const sent = update.sentIds.length
    ? Prisma.sql`ARRAY[${Prisma.join(update.sentIds)}]::int[]`
    : Prisma.sql`ARRAY[]::int[]`;
  const [result] = await tx.$queryRaw<
    Array<{ sent: boolean; changed: boolean }>
  >(Prisma.sql`
    WITH previous AS (
      SELECT "id", "scheduledTelegramMessageIds" FROM "TelegramCrmConversation"
      WHERE ${where}
      FOR UPDATE
    )
    UPDATE "TelegramCrmConversation" c
    SET "scheduledTelegramRevision" = c."scheduledTelegramRevision" + 1, "scheduledTelegramMessageIds" = ARRAY(
      SELECT scheduled_id FROM unnest(previous."scheduledTelegramMessageIds") AS scheduled_id
      WHERE NOT scheduled_id = ANY(${scheduled})
    )
    FROM previous WHERE c."id" = previous."id"
    RETURNING previous."scheduledTelegramMessageIds" && ${sent} AS sent,
      previous."scheduledTelegramMessageIds" && ${scheduled} AS changed
  `);
  if (result?.sent && conversation.contactId) {
    await tx.telegramAdvertiser.updateMany({
      where: {
        id: conversation.contactId,
        workspaceId: scope.workspaceId,
        OR: [
          { manualSalesStatus: null },
          {
            manualSalesStatus: {
              notIn: ['CLOSED', 'DO_NOT_CONTACT', 'VIP', 'VP'],
            },
          },
        ],
      },
      data: {
        manualSalesStatus: 'INTERESTED',
        salesStatusChangedAt: new Date(),
      },
    });
  }
  return result?.changed ? 1 : 0;
}
