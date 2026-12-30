import type { Prisma } from '@prisma/client';

/**
 * Carries a merged client's channels over, before their links. The same channel
 * at both (one chat, or one link leading to it) becomes the target's.
 */
export async function moveClientChannels(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  sourceId: string,
  targetId: string,
) {
  // The client's price follows the channel rule: the target's, else the source's.
  const clients = await tx.telegramAdvertiser.findMany({
    where: { workspaceId, id: { in: [sourceId, targetId] } },
    select: { id: true, leadUnitPrice: true, leadCurrency: true },
  });
  const source = clients.find((client) => client.id === sourceId);
  const target = clients.find((client) => client.id === targetId);
  if (source?.leadUnitPrice && target && !target.leadUnitPrice)
    await tx.telegramAdvertiser.updateMany({
      where: { id: targetId, workspaceId },
      data: {
        leadUnitPrice: source.leadUnitPrice,
        leadCurrency: source.leadCurrency,
      },
    });
  const channels = await tx.telegramAdvertiserChannel.findMany({
    where: { workspaceId, advertiserId: { in: [sourceId, targetId] } },
    include: { links: { select: { normalizedUrl: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const kept = channels.filter((row) => row.advertiserId === targetId);
  for (const row of channels) {
    if (row.advertiserId !== sourceId) continue;
    const urls = new Set(row.links.map((link) => link.normalizedUrl));
    const twin =
      kept.find(
        (item) =>
          item.telegramChatId && item.telegramChatId === row.telegramChatId,
      ) ??
      kept.find(
        (item) =>
          !(item.telegramChatId && row.telegramChatId) &&
          item.links.some((link) => urls.has(link.normalizedUrl)),
      );
    if (!twin) continue;
    await tx.telegramAdvertiserLink.updateMany({
      where: { workspaceId, advertiserChannelId: row.id },
      data: { advertiserChannelId: twin.id },
    });
    await tx.telegramAdvertiserChannel.delete({ where: { id: row.id } });
    // What only the copy knew is kept; live at either client stays live.
    const known = {
      telegramChatId: twin.telegramChatId ?? row.telegramChatId,
      telegramChannelId: twin.telegramChannelId ?? row.telegramChannelId,
      photoUrl: twin.photoUrl ?? row.photoUrl,
      primaryLinkId: twin.primaryLinkId ?? row.primaryLinkId,
      leadUnitPrice: twin.leadUnitPrice ?? row.leadUnitPrice,
      leadCurrency:
        twin.leadUnitPrice === null ? row.leadCurrency : twin.leadCurrency,
      archivedAt: row.archivedAt ? twin.archivedAt : null,
    };
    await tx.telegramAdvertiserChannel.update({
      where: { id: twin.id },
      data: known,
    });
    Object.assign(twin, known);
  }
  await tx.telegramAdvertiserChannel.updateMany({
    where: { workspaceId, advertiserId: sourceId },
    data: { advertiserId: targetId },
  });
}
