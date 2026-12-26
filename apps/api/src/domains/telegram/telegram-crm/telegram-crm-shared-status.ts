import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** Locks the card before looking at its current Telegram identities. */
export async function requireSharedStatusChoice(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  contactId: string,
  choice?: 'ALL' | 'PERSON',
  expectedPeers?: string,
) {
  await tx.$queryRaw`SELECT "id" FROM "TelegramAdvertiser" WHERE "id" = ${contactId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
  // FK key-share protects new attachments; locking current peers also makes
  // departures wait until the membership used for this decision is checked.
  await tx.$queryRaw`SELECT "id" FROM "TelegramCrmPeer" WHERE "workspaceId" = ${workspaceId} AND "contactId" = ${contactId} ORDER BY "id" FOR UPDATE`;
  const peers = await tx.telegramCrmPeer.findMany({
    where: { workspaceId, contactId },
    select: { id: true, telegramUserId: true, username: true, firstName: true, lastName: true, photoUrl: true },
    orderBy: { id: 'asc' },
  });
  const version = peers.map((peer) => peer.id).join(',');
  if (peers.length > 1 && (!choice || expectedPeers !== version)) {
    throw new ConflictException({
      code: 'CRM_SHARED_CONTACT',
      message: 'Choose how to change the status for this shared contact',
      details: { peerCount: peers.length, peerVersion: version },
    });
  }
  // A stale confirmation must not change a card after its membership changes.
  if (choice && expectedPeers !== version) {
    throw new ConflictException({ code: 'CRM_SHARED_CONTACT_CHANGED', message: 'Contact membership changed' });
  }
  return peers;
}
