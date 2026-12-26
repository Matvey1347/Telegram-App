import type { Prisma } from '@prisma/client';

/** The format of an ad may move the removal time after its post was read for sending and before the send started. */
export async function recountRemovalTime(
  tx: Pick<Prisma.TransactionClient, 'telegramManagedPost'>,
  readHours: number | null,
  sent: {
    id: string;
    deleteAt: Date | null;
    deleteAfterHours: number | null;
    publishedAt: Date | null;
  },
) {
  if (!sent.deleteAt || sent.deleteAfterHours === readHours) return;
  await tx.telegramManagedPost.update({
    where: { id: sent.id },
    data: {
      deleteAt:
        sent.deleteAfterHours && sent.publishedAt
          ? new Date(+sent.publishedAt + sent.deleteAfterHours * 3_600_000)
          : null,
    },
  });
}
