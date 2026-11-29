import type { TelegramCrmActivityUpdate } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramCrmEventHub } from './telegram-crm-event-hub.service';

export async function publishCrmPeerActivity(
  prisma: PrismaService,
  events: TelegramCrmEventHub,
  scope: { workspaceId: string; accountId: string },
  updates: TelegramCrmActivityUpdate[],
) {
  const latest = new Map(updates.map((item) => [`${item.telegramUserId}:${item.activity.kind}`, item]));
  const rows = await prisma.telegramCrmConversation.findMany({
    where: { workspaceId: scope.workspaceId, mtprotoAccountId: scope.accountId, state: 'ACTIVE',
      peer: { telegramUserId: { in: [...new Set(updates.map(({ telegramUserId }) => telegramUserId))] } } },
    select: { id: true, peer: { select: { telegramUserId: true } }, contact: { select: { ownerMemberId: true } } },
  });
  const occurredAt = new Date().toISOString();
  for (const row of rows) {
    for (const kind of ['typing', 'presence'] as const) {
      const update = latest.get(`${row.peer.telegramUserId}:${kind}`);
      if (update) events.emit({ type: 'conversation.activity', workspaceId: scope.workspaceId,
        conversationId: row.id, ownerMemberId: row.contact?.ownerMemberId ?? null, occurredAt, activity: update.activity });
    }
  }
}
