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
  archivedAt: Date | null;
  channelName: string;
  channel: { id: string; archivedAt: Date | null } | null;
};

const inUse = (link: MergedLink) =>
  !link.archivedAt && !link.channel?.archivedAt;

/**
 * What the kept link takes from its copy. Live at either client means live after
 * the merge, so a live link never ends up in an archived channel.
 */
function joinedLink(kept: MergedLink, copy: MergedLink) {
  if (!inUse(kept) && !inUse(copy))
    return { advertiserChannelId: (kept.channel ?? copy.channel)?.id };
  const channel = [kept.channel, copy.channel].find(
    (item) => item && !item.archivedAt,
  );
  return {
    archivedAt: null,
    advertiserChannelId: channel?.id ?? null,
    // Without a channel the link shows its own name: that of the live one.
    channelName: (inUse(kept) ? kept : copy).channelName,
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
  await moveClientChannels(tx, workspaceId, sourceId, targetId);
  const links = await tx.telegramAdvertiserLink.findMany({
    where: { workspaceId, advertiserId: { in: [sourceId, targetId] } },
    select: {
      id: true,
      advertiserId: true,
      normalizedUrl: true,
      archivedAt: true,
      channelName: true,
      channel: { select: { id: true, archivedAt: true } },
    },
  });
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
    await tx.telegramAdvertiserLink.delete({ where: { id: link.id } });
  }
  return tx.telegramAdvertiserLink.updateMany({
    where: { workspaceId, advertiserId: sourceId },
    data: { advertiserId: targetId },
  });
}
