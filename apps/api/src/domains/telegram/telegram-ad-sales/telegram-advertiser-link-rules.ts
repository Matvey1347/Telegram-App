import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { moveClientChannels } from './telegram-advertiser-channel-merge';
import { liveLink } from './telegram-advertiser-link-values';
import {
  ensureChannelPrimary,
  lockLinkChannels,
} from './telegram-advertiser-primary-link';

type Links = Pick<
  PrismaClient | Prisma.TransactionClient,
  'telegramAdvertiserLink' | 'telegramAdvertiser'
>;

export function saleCardHandles(card: {
  telegramUsername: string | null;
  contacts: { normalizedValue: string; identityState: string }[];
  crmPeers: { username: string | null }[];
}) {
  const names = card.crmPeers.length
    ? card.crmPeers.map((peer) => peer.username)
    : card.contacts.length
      ? card.contacts
          .filter((item) => item.identityState === 'ACTIVE')
          .map((item) => item.normalizedValue)
      : [card.telegramUsername];
  return names.flatMap((name) =>
    name?.trim() ? [name.trim().replace(/^@/, '').toLowerCase()] : [],
  );
}

// Old sales cards can have only the active username, imported cards only a peer.
// Never join by display name, or let a reused username override a Telegram ID.
export async function saleCardIds(
  db: Pick<Prisma.TransactionClient, 'telegramAdvertiser'>,
  workspaceId: string,
  advertiserId: string,
  ownerMemberId?: string,
) {
  const scope = { workspaceId, ownerMemberId, archivedAt: null };
  const contact = {
    identityState: 'ACTIVE',
    type: 'TELEGRAM_USERNAME' as const,
  };
  const card = await db.telegramAdvertiser.findFirst({
    where: { ...scope, id: advertiserId },
    select: {
      telegramUsername: true,
      contacts: {
        where: { type: contact.type },
        select: { normalizedValue: true, identityState: true },
      },
      crmPeers: { select: { username: true, telegramUserId: true } },
    },
  });
  if (!card) return [];
  const handles = saleCardHandles(card);
  if (!handles.length) return [advertiserId];
  const username = { in: handles, mode: 'insensitive' as const };
  const matches = await db.telegramAdvertiser.findMany({
    where: {
      ...scope,
      OR: [
        { crmPeers: { some: { username } } },
        {
          crmPeers: { none: {} },
          contacts: { some: { ...contact, normalizedValue: username } },
        },
        {
          crmPeers: { none: {} },
          contacts: { none: { type: contact.type } },
          telegramUsername: username,
        },
      ],
    },
    select: { id: true, crmPeers: { select: { telegramUserId: true } } },
  });
  const peers = new Set(
    matches.flatMap((row) => row.crmPeers.map((peer) => peer.telegramUserId)),
  );
  return peers.size > 1 ? [advertiserId] : matches.map((row) => row.id);
}

/** A placement may only advertise a live link of the client who is buying. */
export async function assertClientLinks(
  db: Links,
  workspaceId: string,
  advertiserId: string | null,
  placements: Array<{ advertiserLinkId?: string | null }>,
  ownerScope?: () => Promise<string | undefined>,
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
  if (found === ids.length) return;
  if (advertiserId) {
    const cards = await saleCardIds(
      db,
      workspaceId,
      advertiserId,
      await ownerScope?.(),
    );
    if (
      cards.length > 1 &&
      (await db.telegramAdvertiserLink.count({
        where: {
          id: { in: ids },
          workspaceId,
          advertiserId: { in: cards },
          ...liveLink,
        },
      })) === ids.length
    )
      return;
  }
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
  const initialChannels = await tx.telegramAdvertiserChannel.findMany({
    where: both,
    select: { id: true },
  });
  await lockLinkChannels(
    tx,
    initialChannels.map((channel) => channel.id),
  );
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
    const updatedTwin = await tx.telegramAdvertiserLink.update({
      where: { id: twin.id },
      data: joinedLink(twin, link),
      select: { advertiserChannelId: true },
    });
    if (updatedTwin.advertiserChannelId)
      await tx.telegramAdvertiserChannel.updateMany({
        where: {
          workspaceId,
          id: updatedTwin.advertiserChannelId,
          primaryLinkId: link.id,
        },
        data: { primaryLinkId: twin.id },
      });
    if (link.used) used.add(twin.id);
    await tx.telegramAdvertiserLink.delete({ where: { id: link.id } });
  }
  await tx.telegramAdvertiserLink.updateMany({
    where: { ...both, id: { notIn: [...used] }, ...liveLink },
    data: { archivedAt: new Date() },
  });
  const updated = await tx.telegramAdvertiserLink.updateMany({
    where: { workspaceId, advertiserId: sourceId },
    data: { advertiserId: targetId },
  });
  const channels = await tx.telegramAdvertiserChannel.findMany({
    where: { workspaceId, advertiserId: targetId },
    select: { id: true },
  });
  await lockLinkChannels(
    tx,
    channels.map((channel) => channel.id),
  );
  for (const channel of channels) await ensureChannelPrimary(tx, channel.id);
  return updated;
}
