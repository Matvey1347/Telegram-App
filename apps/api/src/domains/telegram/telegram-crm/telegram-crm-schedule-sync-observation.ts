import type { Prisma } from '@prisma/client';
import type { TelegramCrmMtprotoHandle } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';

export const crmScheduleConversationSelect = {
  id: true,
  contactId: true,
  telegramAccessHash: true,
  scheduledTelegramMessageIds: true,
  scheduledTelegramRevision: true,
  peer: { select: { telegramUserId: true, username: true } },
  contact: { select: { ownerMemberId: true } },
} satisfies Prisma.TelegramCrmConversationSelect;
export type CrmScheduleConversation = Prisma.TelegramCrmConversationGetPayload<{
  select: typeof crmScheduleConversationSelect;
}>;

export async function readCrmScheduledMessageIds(
  handle: TelegramCrmMtprotoHandle,
  row: CrmScheduleConversation,
) {
  if (!handle.getScheduledMessageIds)
    throw new Error('Telegram scheduled history is unavailable');
  const peer = row.telegramAccessHash
    ? {
        telegramUserId: row.peer.telegramUserId,
        telegramAccessHash: row.telegramAccessHash,
      }
    : await handle.resolvePrivatePeer(row.peer);
  const ids = [...new Set(await handle.getScheduledMessageIds(peer))];
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0 || id > 2147483647))
    throw new Error('CRM_SCHEDULE_INVALID_MESSAGE_IDS');
  return ids;
}

export function sameCrmScheduledIds(left: number[], right: number[]) {
  return left.length === right.length && left.every((id) => right.includes(id));
}
