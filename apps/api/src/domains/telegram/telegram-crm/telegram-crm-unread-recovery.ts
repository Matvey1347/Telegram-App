import type { TelegramCrmChatActions } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import type { PrismaService } from '../../../prisma/prisma.service';
import { applyCrmReadSnapshot } from './telegram-crm-chat-read-snapshot';
import type { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';

export async function repairCrmUnreadAfterRecovery(
  prisma: PrismaService,
  publisher: Pick<TelegramCrmMessageBatchWriter, 'emitReadsAfterCommit'>,
  account: { workspaceId: string; id: string },
  actions: TelegramCrmChatActions,
  isCurrent: () => boolean,
  conversationId?: string,
) {
  if (!actions.getReadStates || !isCurrent()) return;
  const rows = await prisma.telegramCrmConversation.findMany({
    where: {
      ...(conversationId ? { id: conversationId } : {}),
      workspaceId: account.workspaceId,
      mtprotoAccountId: account.id,
      unreadCount: { gt: 0 },
      telegramAccessHash: { not: null },
    },
    take: conversationId ? 1 : 100,
    orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true, unreadCount: true, lastReadInboxTelegramMessageId: true,
      telegramAccessHash: true, telegramCrmPeerId: true, contactId: true,
      contact: { select: { ownerMemberId: true } },
      peer: { select: { telegramUserId: true } },
    },
  });
  if (!rows.length || !isCurrent()) return;
  const snapshots = await actions.getReadStates(rows.flatMap((row) =>
    row.telegramAccessHash ? [{ telegramUserId: row.peer.telegramUserId, telegramAccessHash: row.telegramAccessHash }] : [],
  ));
  for (const row of rows) {
    if (!isCurrent()) break;
    const snapshot = snapshots.get(row.peer.telegramUserId);
    if (!snapshot || snapshot.readInboxMaxId < (row.lastReadInboxTelegramMessageId ?? 0)) continue;
    if (snapshot.unreadCount === row.unreadCount &&
        snapshot.readInboxMaxId === (row.lastReadInboxTelegramMessageId ?? 0)) continue;
    const result = await prisma.$transaction((tx) =>
      applyCrmReadSnapshot(tx, { id: row.id, workspaceId: account.workspaceId }, snapshot),
    );
    if (!result.changed) continue;
    publisher.emitReadsAfterCommit(account.workspaceId, [{
      conversationId: row.id,
      peerId: row.telegramCrmPeerId,
      contactId: row.contactId,
      ownerMemberId: row.contact?.ownerMemberId ?? null,
      unreadCount: result.unreadCount,
      unreadChanged: row.unreadCount !== result.unreadCount,
    }]);
  }
}
