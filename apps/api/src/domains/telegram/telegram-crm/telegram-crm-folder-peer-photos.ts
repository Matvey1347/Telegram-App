import { Prisma } from '@prisma/client';
import type { TelegramCrmMtprotoDialog } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';

export async function syncCrmFolderPeerPhotos(
  tx: Prisma.TransactionClient,
  account: { id: string; workspaceId: string },
  dialogs: TelegramCrmMtprotoDialog[],
) {
  const photos = dialogs.flatMap(({ peer }) => peer.photoUrl?.startsWith('data:image/webp;')
    ? [Prisma.sql`(${peer.telegramUserId}::text, ${peer.photoUrl}::text)`] : []);
  if (!photos.length) return;
  await tx.$executeRaw(Prisma.sql`
    UPDATE "TelegramCrmPeer" AS peer SET "photoUrl" = incoming.url, "updatedAt" = NOW()
    FROM (VALUES ${Prisma.join(photos)}) AS incoming(telegram_user_id, url)
    WHERE peer."workspaceId" = ${account.workspaceId}
      AND peer."telegramUserId" = incoming.telegram_user_id
      AND peer."photoUrl" IS DISTINCT FROM incoming.url
      AND EXISTS (
        SELECT 1 FROM "TelegramCrmConversation" AS conversation
        WHERE conversation."workspaceId" = peer."workspaceId"
          AND conversation."telegramCrmPeerId" = peer.id
          AND conversation."mtprotoAccountId" = ${account.id}
      )
  `);
}
