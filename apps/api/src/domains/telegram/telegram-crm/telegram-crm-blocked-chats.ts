import { Prisma } from '@prisma/client';

type Scope = { workspaceId: string; accountId: string };
type Reader = Pick<Prisma.TransactionClient, 'telegramCrmBlockedChat'>;

/**
 * Sync writers hold this lock shared, removing a chat holds it exclusively:
 * a writer either sees the block or finishes before the chat is removed.
 */
export async function lockCrmBlockedChats(
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  accountId: string,
  mode: 'shared' | 'exclusive',
) {
  const key = `crm-blocked-chats:${accountId}`;
  await tx.$executeRaw(
    mode === 'shared'
      ? Prisma.sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`
      : Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
  );
}

/** `blocked`: removed for good. `allowedAt`: allowed again, older messages stay out. */
export async function readCrmBlockedChats(
  db: Reader,
  scope: Scope,
  telegramUserIds: string[],
) {
  const ids = [...new Set(telegramUserIds)];
  const rows = ids.length
    ? await db.telegramCrmBlockedChat.findMany({
        where: {
          workspaceId: scope.workspaceId,
          mtprotoAccountId: scope.accountId,
          telegramUserId: { in: ids },
        },
        select: { telegramUserId: true, allowedAt: true },
      })
    : [];
  const blocked = new Set<string>();
  const allowedAt = new Map<string, Date>();
  for (const row of rows ?? []) {
    if (row.allowedAt) allowedAt.set(row.telegramUserId, row.allowedAt);
    else blocked.add(row.telegramUserId);
  }
  return { blocked, allowedAt };
}

/** The same read inside a writing transaction, safe against a removal running right now. */
export async function guardCrmBlockedChats(
  tx: Prisma.TransactionClient,
  scope: Scope,
  telegramUserIds: string[],
) {
  if (!telegramUserIds.length)
    return { blocked: new Set<string>(), allowedAt: new Map<string, Date>() };
  await lockCrmBlockedChats(tx, scope.accountId, 'shared');
  return readCrmBlockedChats(tx, scope, telegramUserIds);
}
