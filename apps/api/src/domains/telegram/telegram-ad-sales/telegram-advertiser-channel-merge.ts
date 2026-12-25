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
    // The later answer about the access is the one that still holds.
    const fresher =
      (row.accessCheckedAt?.getTime() ?? 0) >
      (twin.accessCheckedAt?.getTime() ?? 0)
        ? row
        : twin;
    // What only the copy knew is kept; live at either client stays live.
    const known = {
      telegramChatId: twin.telegramChatId ?? row.telegramChatId,
      telegramChannelId: twin.telegramChannelId ?? row.telegramChannelId,
      photoUrl: twin.photoUrl ?? row.photoUrl,
      access: fresher.access,
      accessCheckedAt: fresher.accessCheckedAt,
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
