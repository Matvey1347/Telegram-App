import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** Locks in the order used by incoming messages, then rechecks membership. */
export async function requireSharedStatusChoice(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  contactId: string,
  choice?: 'ALL' | 'PERSON',
  expectedPeers?: string,
) {
  const before = await tx.telegramCrmPeer.findMany({
    where: { workspaceId, contactId },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  await tx.$queryRaw`SELECT "id" FROM "TelegramCrmConversation" WHERE "workspaceId" = ${workspaceId} AND "contactId" = ${contactId} ORDER BY "id" FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "TelegramCrmPeer" WHERE "workspaceId" = ${workspaceId} AND "contactId" = ${contactId} ORDER BY "id" FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "TelegramAdvertiser" WHERE "id" = ${contactId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
  const peers = await tx.telegramCrmPeer.findMany({
    where: { workspaceId, contactId },
    select: {
      id: true,
      telegramUserId: true,
      username: true,
      firstName: true,
      lastName: true,
      photoUrl: true,
    },
    orderBy: { id: 'asc' },
  });
  const version = peers.map((peer) => peer.id).join(',');
  if (before.map((peer) => peer.id).join(',') !== version) {
    throw new ConflictException({
      code: 'CRM_SHARED_CONTACT_CHANGED',
      message: 'Contact membership changed',
    });
  }
  if (peers.length > 1 && (!choice || expectedPeers !== version)) {
    throw new ConflictException({
      code: 'CRM_SHARED_CONTACT',
      message: 'Choose how to change the status for this shared contact',
      details: { peerCount: peers.length, peerVersion: version },
    });
  }
  // A stale confirmation must not change a card after its membership changes.
  if (choice && expectedPeers !== version) {
    throw new ConflictException({
      code: 'CRM_SHARED_CONTACT_CHANGED',
      message: 'Contact membership changed',
    });
  }
  return peers;
}

export async function retryCrmDeadlock<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error: unknown) {
      const meta =
        typeof error === 'object' && error !== null && 'meta' in error
          ? error.meta
          : null;
      const adapter =
        typeof meta === 'object' &&
        meta !== null &&
        'driverAdapterError' in meta
          ? meta.driverAdapterError
          : null;
      const cause =
        typeof adapter === 'object' && adapter !== null && 'cause' in adapter
          ? adapter.cause
          : null;
      const deadlock =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'P2034' ||
          error.code === '40P01' ||
          (error.code === 'P2010' &&
            ((typeof meta === 'object' &&
              meta !== null &&
              'code' in meta &&
              meta.code === '40P01') ||
              (typeof cause === 'object' &&
                cause !== null &&
                'originalCode' in cause &&
                cause.originalCode === '40P01'))));
      if (!deadlock) throw error;
      if (attempt === 2)
        throw new ConflictException(
          'CRM contact changed; refresh and try again',
        );
    }
  }
}
