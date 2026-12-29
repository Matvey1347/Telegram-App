import type { Prisma } from '@prisma/client';
import { isCrmBotPeer } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { ensureCrmPeerCard } from './telegram-crm-peer-card';
import { retryCrmDeadlock } from './telegram-crm-shared-status';

const PAGE_SIZE = 200;

/** Gives a card to every person whose chat in this account still has none. */
export async function ensureExistingCrmCards(
  prisma: PrismaService,
  input: {
    workspaceId: string;
    accountId: string;
    fallback: { ownerMemberId: string | null; userId: string | null };
    isCurrent?: () => boolean;
  },
) {
  const { workspaceId, accountId, fallback } = input;
  const result = { linked: 0, failed: 0 };
  let after: string | undefined;
  for (;;) {
    const peers = await prisma.telegramCrmPeer.findMany({
      where: {
        workspaceId,
        ...(after ? { id: { gt: after } } : {}),
        OR: [{ isBot: null }, { isBot: false }],
        conversations: { some: { mtprotoAccountId: accountId, contactId: null } },
      } satisfies Prisma.TelegramCrmPeerWhereInput,
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
      select: { id: true, isBot: true, username: true, telegramUserId: true },
    });
    for (const peer of peers) {
      if (input.isCurrent && !input.isCurrent()) return result;
      if (isCrmBotPeer(peer)) continue;
      try {
        await retryCrmDeadlock(() =>
          prisma.$transaction((tx) =>
            ensureCrmPeerCard(tx, { workspaceId, peerId: peer.id, stage: 'NEW', fallback }),
          ),
        );
        result.linked += 1;
      } catch {
        // One broken chat must not leave the rest without cards; the next start retries it.
        result.failed += 1;
      }
    }
    if (peers.length < PAGE_SIZE) return result;
    after = peers.at(-1)!.id;
  }
}
