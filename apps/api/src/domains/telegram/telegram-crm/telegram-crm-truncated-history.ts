import type { PrismaService } from '../../../prisma/prisma.service';
import type {
  TelegramCrmMtprotoDialog,
  TelegramCrmMtprotoHandle,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import type { TelegramCrmBatchStoreService } from './telegram-crm-batch-store.service';

/** Backfill the period that Telegram could not return as a difference. */
export async function recoverCrmTruncatedHistory(input: {
  prisma: PrismaService;
  store: TelegramCrmBatchStoreService;
  handle: TelegramCrmMtprotoHandle;
  workspaceId: string;
  accountId: string;
  dialogs: TelegramCrmMtprotoDialog[];
  since: Date;
  resume?: { userId: string; cursor: number | 'done' };
  saveProgress?: (userId: string, cursor: number | 'done') => Promise<void>;
}) {
  if (!input.dialogs.length) return 0;
  const dialogs = new Map(
    input.dialogs.map((dialog) => [dialog.peer.telegramUserId, dialog]),
  );
  const conversations = await input.prisma.telegramCrmConversation.findMany({
    where: {
      workspaceId: input.workspaceId,
      mtprotoAccountId: input.accountId,
      peer: { telegramUserId: { in: [...dialogs.keys()] } },
    },
    select: {
      id: true,
      contactId: true,
      telegramAccessHash: true,
      peer: { select: { telegramUserId: true } },
    },
  });
  const byUserId = new Map(
    conversations.map((row) => [row.peer.telegramUserId, row]),
  );
  const resumeIndex = input.resume
    ? input.dialogs.findIndex(
        (dialog) => dialog.peer.telegramUserId === input.resume!.userId,
      )
    : -1;
  let imported = 0;
  for (const dialog of input.dialogs.slice(Math.max(0, resumeIndex))) {
    const userId = dialog.peer.telegramUserId;
    const conversation = byUserId.get(userId);
    if (!conversation) continue;
    if (dialog.lastMessage && dialog.lastMessage.sentAt < input.since) continue;
    if (input.resume?.userId === userId && input.resume.cursor === 'done')
      continue;
    let cursor: number | null =
      input.resume?.userId === userId && typeof input.resume.cursor === 'number'
        ? input.resume.cursor
        : null;
    for (;;) {
      const page = await input.handle.getHistory({
        telegramUserId: userId,
        telegramAccessHash:
          conversation.telegramAccessHash ??
          dialogs.get(userId)!.peer.telegramAccessHash,
        beforeTelegramMessageId: cursor,
        limit: 100,
      });
      const stored = await input.store.importHistory({
        workspaceId: input.workspaceId,
        accountId: input.accountId,
        conversation: {
          id: conversation.id,
          contactId: conversation.contactId,
        },
        messages: page.messages,
        nextBeforeTelegramMessageId: page.nextBeforeTelegramMessageId,
        exhausted: page.exhausted,
        preserveHistoryCursor: true,
      });
      imported += stored.imported;
      for (const direction of ['INBOUND', 'OUTBOUND'] as const) {
        const latest = page.messages
          .filter(
            (message) =>
              message.direction === direction && message.sentAt >= input.since,
          )
          .reduce<Date | null>(
            (value, message) =>
              !value || message.sentAt > value ? message.sentAt : value,
            null,
          );
        if (!latest) continue;
        const field =
          direction === 'INBOUND' ? 'lastInboundAt' : 'lastOutboundAt';
        const data = { [field]: latest };
        const older = { OR: [{ [field]: null }, { [field]: { lt: latest } }] };
        await input.prisma.telegramCrmConversation.updateMany({
          where: {
            id: conversation.id,
            workspaceId: input.workspaceId,
            ...older,
          },
          data,
        });
        if (conversation.contactId)
          await input.prisma.telegramAdvertiser.updateMany({
            where: {
              id: conversation.contactId,
              workspaceId: input.workspaceId,
              ...older,
            },
            data,
          });
      }
      if (
        page.exhausted ||
        page.messages.some((message) => message.sentAt < input.since)
      ) {
        await input.saveProgress?.(userId, 'done');
        break;
      }
      if (
        !page.nextBeforeTelegramMessageId ||
        (cursor != null && page.nextBeforeTelegramMessageId >= cursor)
      )
        throw new Error(
          'Telegram history pagination stopped during CRM reimport',
        );
      cursor = page.nextBeforeTelegramMessageId;
      await input.saveProgress?.(userId, cursor);
    }
  }
  return imported;
}
