import type { Prisma } from '@prisma/client';
import type {
  TelegramCrmChatReadState,
  TelegramCrmMtprotoDialog,
  TelegramCrmMtprotoHandle,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { applyCrmReadSnapshot } from './telegram-crm-chat-read-snapshot';

type ReadContext = { workspaceId: string; accountId: string };
export type CrmInitialReadEvidence = {
  revisionByPeer: ReadonlyMap<string, number>;
  snapshots: ReadonlyMap<string, TelegramCrmChatReadState>;
};

/** Capture committed revisions before reading fresh remote peer snapshots. */
export async function readInitialDialogEvidence(
  db: Prisma.TransactionClient,
  context: ReadContext,
  dialogs: TelegramCrmMtprotoDialog[],
  handle: TelegramCrmMtprotoHandle,
): Promise<CrmInitialReadEvidence> {
  const rows = await db.telegramCrmConversation.findMany({
    where: {
      workspaceId: context.workspaceId,
      mtprotoAccountId: context.accountId,
      peer: {
        telegramUserId: {
          in: dialogs.map((dialog) => dialog.peer.telegramUserId),
        },
      },
    },
    select: {
      readProjectionRevision: true,
      peer: { select: { telegramUserId: true } },
    },
  });
  const snapshots =
    dialogs.length && handle.chatActions?.getReadStates
      ? await handle.chatActions.getReadStates(
          dialogs.map((dialog) => ({
            telegramUserId: dialog.peer.telegramUserId,
            telegramAccessHash: dialog.peer.telegramAccessHash,
          })),
        )
      : new Map<string, TelegramCrmChatReadState>();
  return {
    revisionByPeer: new Map(
      rows.map((row) => [row.peer.telegramUserId, row.readProjectionRevision]),
    ),
    snapshots,
  };
}

type LockedConversation = {
  id: string;
  telegramUserId: string;
  readProjectionRevision: number;
};
export async function lockInitialDialogReadEvidence(
  tx: Prisma.TransactionClient,
  context: ReadContext,
  ids: string[],
  evidence: CrmInitialReadEvidence,
  newIds: Set<string>,
) {
  if (!ids.length) return new Map<string, LockedConversation>();
  const rows = await tx.$queryRaw<LockedConversation[]>`
    SELECT conversation.id, conversation."readProjectionRevision", peer."telegramUserId"
    FROM "TelegramCrmConversation" conversation
    JOIN "TelegramCrmPeer" peer ON peer.id=conversation."telegramCrmPeerId"
    WHERE conversation."workspaceId"=${context.workspaceId}
      AND conversation."mtprotoAccountId"=${context.accountId}
      AND conversation.id=ANY(${ids}::text[])
    ORDER BY conversation.id FOR UPDATE OF conversation
  `;
  return new Map(
    rows
      .filter(
        (row) =>
          newIds.has(row.id) ||
          (evidence.snapshots.has(row.telegramUserId) &&
            evidence.revisionByPeer.get(row.telegramUserId) ===
              row.readProjectionRevision),
      )
      .map((row) => [row.id, row]),
  );
}

export async function projectInitialDialogReadEvidence(
  tx: Prisma.TransactionClient,
  context: ReadContext,
  eligible: Map<string, LockedConversation>,
  evidence: CrmInitialReadEvidence,
  dialogs: TelegramCrmMtprotoDialog[],
) {
  const dialogByPeer = new Map(
    dialogs.map((dialog) => [dialog.peer.telegramUserId, dialog]),
  );
  const counts = new Map<string, number>();
  for (const row of eligible.values()) {
    const snapshot = evidence.snapshots.get(row.telegramUserId);
    const unreadCount = snapshot
      ? (
          await applyCrmReadSnapshot(
            tx,
            { workspaceId: context.workspaceId, id: row.id },
            snapshot,
          )
        ).unreadCount
      : dialogByPeer.get(row.telegramUserId)!.unreadCount;
    counts.set(row.id, unreadCount);
  }
  return counts;
}
