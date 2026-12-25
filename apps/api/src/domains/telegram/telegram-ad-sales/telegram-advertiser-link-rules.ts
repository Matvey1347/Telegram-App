import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { moveClientChannels } from './telegram-advertiser-channel-merge';
import { liveLink } from './telegram-advertiser-link-values';

type Links = Pick<
  PrismaClient | Prisma.TransactionClient,
  'telegramAdvertiserLink'
>;

/** A placement may only advertise a live link of the client who is buying. */
export async function assertClientLinks(
  db: Links,
  workspaceId: string,
  advertiserId: string | null,
  placements: Array<{ advertiserLinkId?: string | null }>,
) {
  const ids = [
    ...new Set(
      placements.flatMap((placement) => placement.advertiserLinkId || []),
    ),
  ];
  if (!ids.length) return;
  const found = advertiserId
    ? await db.telegramAdvertiserLink.count({
        where: {
          id: { in: ids },
          workspaceId,
          advertiserId,
          ...liveLink,
        },
      })
    : 0;
  if (found !== ids.length)
    throw new BadRequestException('The link does not belong to this client');
}

type MergedLink = {
  used: boolean;
  channelName: string;
  channel: { id: string; archivedAt: Date | null } | null;
};

/**
 * What the kept link takes from its copy. Live at either client means live after
 * the merge, so a live link never ends up in an archived channel.
 */
function joinedLink(kept: MergedLink, copy: MergedLink) {
  if (!kept.used && !copy.used)
    return { advertiserChannelId: (kept.channel ?? copy.channel)?.id };
  const channel = [kept.channel, copy.channel].find(
    (item) => item && !item.archivedAt,
  );
  return {
    archivedAt: null,
    advertiserChannelId: channel?.id ?? null,
    // Without a channel the link shows its own name: that of the live one.
    channelName: (kept.used ? kept : copy).channelName,
  };
}

/**
 * Carries a merged client's links over. A link both had becomes one: the
 * placements of the source's copy move to the target's.
 */
export async function moveClientLinks(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  sourceId: string,
  targetId: string,
) {
  const both = { workspaceId, advertiserId: { in: [sourceId, targetId] } };
  // Decided before the channels join: a channel live at one client must not put
  // to work a link that only the other client's archived channel kept away.
  const used = new Set(
    (
      await tx.telegramAdvertiserLink.findMany({
        where: { ...both, ...liveLink },
        select: { id: true },
      })
    ).map((link) => link.id),
  );
  await moveClientChannels(tx, workspaceId, sourceId, targetId);
  const rows = await tx.telegramAdvertiserLink.findMany({
    where: both,
    select: {
      id: true,
      advertiserId: true,
      normalizedUrl: true,
      channelName: true,
      channel: { select: { id: true, archivedAt: true } },
    },
  });
  const links = rows.map((row) => ({ ...row, used: used.has(row.id) }));
  const kept = new Map(
    links
      .filter((link) => link.advertiserId === targetId)
      .map((link) => [link.normalizedUrl, link]),
  );
  for (const link of links) {
    const twin = kept.get(link.normalizedUrl);
    if (link.advertiserId !== sourceId || !twin) continue;
    await tx.telegramAdSalePlacement.updateMany({
      where: { workspaceId, advertiserLinkId: link.id },
      data: { advertiserLinkId: twin.id },
    });
    await tx.telegramAdvertiserLink.update({
      where: { id: twin.id },
      data: joinedLink(twin, link),
    });
    if (link.used) used.add(twin.id);
    await tx.telegramAdvertiserLink.delete({ where: { id: link.id } });
  }
  await tx.telegramAdvertiserLink.updateMany({
    where: { ...both, id: { notIn: [...used] }, ...liveLink },
    data: { archivedAt: new Date() },
  });
  return tx.telegramAdvertiserLink.updateMany({
    where: { workspaceId, advertiserId: sourceId },
    data: { advertiserId: targetId },
  });
}
