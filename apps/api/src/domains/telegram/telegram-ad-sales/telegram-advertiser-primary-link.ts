import { Prisma } from '@prisma/client';

/** Lock channels in a consistent order before changing their links. */
export async function lockLinkChannels(
  tx: Prisma.TransactionClient,
  ids: Array<string | null | undefined>,
) {
  const distinct = [
    ...new Set(ids.filter((id): id is string => Boolean(id))),
  ].sort();
  if (distinct.length)
    await tx.$queryRaw`SELECT "id" FROM "TelegramAdvertiserChannel" WHERE "id" IN (${Prisma.join(distinct)}) ORDER BY "id" FOR UPDATE`;
}

/** Keep a live selection; only choose the oldest when the old choice is gone. */
export async function ensureChannelPrimary(
  tx: Prisma.TransactionClient,
  id: string | null | undefined,
) {
  if (!id) return;
  const channel = await tx.telegramAdvertiserChannel.findUnique({
    where: { id },
    select: {
      primaryLink: {
        select: { id: true, advertiserChannelId: true, archivedAt: true },
      },
      links: {
        where: { archivedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 1,
        select: { id: true },
      },
    },
  });
  if (!channel) return;
  const primary = channel.primaryLink;
  if (primary && primary.advertiserChannelId === id && !primary.archivedAt)
    return;
  await tx.telegramAdvertiserChannel.update({
    where: { id },
    data: { primaryLinkId: channel.links[0]?.id ?? null },
  });
}
