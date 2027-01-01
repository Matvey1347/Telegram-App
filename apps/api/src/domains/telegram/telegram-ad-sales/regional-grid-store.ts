import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { normalizeClientLink } from '@telegram-system/shared';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { findRegionalChannel } from './regional-channel-match';
import { channelTitle, saveLink } from './telegram-advertiser-link-values';
import { findOwnChannels } from './telegram-advertiser-own-channel';

type Client = { workspaceId: string; advertiserId: string; userId: string };
type Entry = {
  title: string;
  region: string;
  url: string;
  telegramChatId: string | null;
  verificationStatus: 'match' | 'unknown';
};

/** Use the first live entry if the saved primary was archived or removed. */
export function withLivePrimary<
  T extends {
    id: string;
    isPrimary: boolean;
    channel: { archivedAt: Date | null };
    link: { archivedAt: Date | null };
  },
>(entries: T[]): T[] {
  const live = entries.filter(
    (entry) => !entry.channel.archivedAt && !entry.link.archivedAt,
  );
  const chosen = live.find((entry) => entry.isPrimary) ?? live[0];
  return entries.map((entry) => ({
    ...entry,
    isPrimary: entry.id === chosen?.id,
  }));
}

/** Persist a batch after its links have been inspected by the server. */
export async function saveRegionalGrid(
  db: PrismaClient,
  client: Client,
  items: Entry[],
  primary: number,
) {
  return db.$transaction(
    (tx) => saveRegionalGridTransaction(tx, client, items, primary),
    { timeout: 30000 },
  );
}

export async function saveRegionalGridTransaction(
  tx: Prisma.TransactionClient,
  client: Client,
  items: Entry[],
  primary: number,
) {
  if (
    !items.length ||
    !Number.isInteger(primary) ||
    primary < 0 ||
    primary >= items.length
  )
    throw new BadRequestException('Choose a primary regional channel');
  const locked = await tx.$queryRaw<
    { id: string }[]
  >`SELECT "id" FROM "TelegramAdvertiser" WHERE "id" = ${client.advertiserId} AND "workspaceId" = ${client.workspaceId} FOR NO KEY UPDATE`;
  if (!locked.length) throw new NotFoundException('Client not found');
  const scope = {
    workspaceId: client.workspaceId,
    advertiserId: client.advertiserId,
  };
  const normalized = items.map((item) => {
    const url = normalizeClientLink(item.url);
    if (!url) throw new BadRequestException('This is not a link');
    return url;
  });
  if (new Set(normalized).size !== normalized.length)
    throw new ConflictException('A link appears twice in the grid');
  const channels = await tx.telegramAdvertiserChannel.findMany({
    where: scope,
    select: {
      id: true,
      title: true,
      telegramChatId: true,
      telegramChannelId: true,
      archivedAt: true,
    },
  });
  const ownChannelOf = await findOwnChannels(
    tx,
    client.workspaceId,
    items.map((item) => item.url),
  );
  const existingLinks = await tx.telegramAdvertiserLink.findMany({
    where: { ...scope, normalizedUrl: { in: normalized } },
    select: {
      id: true,
      normalizedUrl: true,
      advertiserChannelId: true,
      archivedAt: true,
    },
  });
  const linksByUrl = new Map(
    existingLinks.map((link) => [link.normalizedUrl, link]),
  );
  const grid = await tx.telegramAdvertiserRegionalGrid.create({ data: scope });
  const used = new Set<string>();
  const newChannels: Prisma.TelegramAdvertiserChannelCreateManyInput[] = [];
  const newLinks: Prisma.TelegramAdvertiserLinkCreateManyInput[] = [];
  const pendingLinks: Array<{ index: number; channelId: string; url: string }> =
    [];
  const entries: Prisma.TelegramAdvertiserRegionalGridEntryCreateManyInput[] =
    [];
  const today = new Date(new Date().toISOString().slice(0, 10));
  for (const [position, item] of items.entries()) {
    const title = channelTitle(item.title);
    const region = channelTitle(item.region);
    if (title.length > 160 || region.length > 160)
      throw new BadRequestException('Name or region is too long');
    const normalizedUrl = normalized[position];
    const savedLink = linksByUrl.get(normalizedUrl);
    const stored = savedLink?.archivedAt ? undefined : savedLink;
    const own = ownChannelOf(item.url);
    const telegramChatId = item.telegramChatId ?? own?.telegramChatId ?? null;
    if (
      own?.telegramChatId &&
      item.telegramChatId &&
      normalizeTelegramChannelId(own.telegramChatId) !==
        normalizeTelegramChannelId(item.telegramChatId)
    )
      throw new ConflictException('This link resolves to a different channel');
    const normalizeTitle = (value: string) =>
      value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    if (
      own &&
      item.verificationStatus !== 'match' &&
      normalizeTitle(own.title) !== normalizeTitle(title)
    )
      throw new ConflictException('Channel name differs from Telegram');
    const ownMatch =
      own &&
      channels.find((row) => row.telegramChannelId === own.telegramChannelId);
    const identityMatch = findRegionalChannel(channels, {
      title,
      telegramChatId,
    });
    if (ownMatch && identityMatch && ownMatch.id !== identityMatch)
      throw new ConflictException('Channel identity is ambiguous');
    const byLink = channels.find(
      (row) => row.id === stored?.advertiserChannelId,
    );
    const matchedId = ownMatch?.id ?? identityMatch ?? byLink?.id;
    if (
      stored?.advertiserChannelId &&
      (stored.advertiserChannelId !== matchedId || !byLink)
    )
      throw new ConflictException(
        'This link belongs to another client channel',
      );
    if (
      byLink?.telegramChatId &&
      telegramChatId &&
      normalizeTelegramChannelId(byLink.telegramChatId) !==
        normalizeTelegramChannelId(telegramChatId)
    )
      throw new ConflictException('This link resolves to a different channel');
    let channel = channels.find((row) => row.id === matchedId);
    if (channel && used.has(channel.id))
      throw new ConflictException('A channel appears twice in the grid');
    if (
      channel?.telegramChannelId &&
      own &&
      channel.telegramChannelId !== own.telegramChannelId
    )
      throw new ConflictException('This link resolves to a different channel');
    if (!channel) {
      channel = {
        id: randomUUID(),
        title,
        telegramChatId,
        telegramChannelId: own?.telegramChannelId ?? null,
        archivedAt: null,
      };
      newChannels.push({
        ...scope,
        ...channel,
        photoUrl: own?.photoUrl,
        createdByUserId: client.userId,
      });
      channels.push(channel);
    } else if (
      (!channel.telegramChatId &&
        telegramChatId &&
        (item.verificationStatus === 'match' || own)) ||
      (own && !channel.telegramChannelId)
    ) {
      const updated = await tx.telegramAdvertiserChannel.updateMany({
        where: {
          id: channel.id,
          ...scope,
          telegramChatId: channel.telegramChatId,
          telegramChannelId: channel.telegramChannelId,
        },
        data: {
          telegramChatId: channel.telegramChatId ?? telegramChatId,
          telegramChannelId:
            channel.telegramChannelId ?? own?.telegramChannelId,
        },
      });
      if (!updated.count)
        throw new ConflictException('Channel identity changed; retry');
      channel.telegramChatId ??= telegramChatId;
      channel.telegramChannelId ??= own?.telegramChannelId ?? null;
    }
    if (channel.archivedAt) {
      const restored = await tx.telegramAdvertiserChannel.updateMany({
        where: { id: channel.id, ...scope, archivedAt: channel.archivedAt },
        data: { archivedAt: null },
      });
      if (!restored.count)
        throw new ConflictException('Channel archive state changed; retry');
      channel.archivedAt = null;
    }
    if (used.has(channel.id))
      throw new ConflictException('A channel appears twice in the grid');
    used.add(channel.id);
    let linkId = stored?.advertiserChannelId === channel.id ? stored.id : '';
    if (!linkId && !savedLink) {
      linkId = randomUUID();
      newLinks.push({
        ...scope,
        id: linkId,
        advertiserChannelId: channel.id,
        channelName: channel.title,
        url: item.url.trim(),
        normalizedUrl,
        addedOn: today,
        createdByUserId: client.userId,
      });
    } else if (!linkId)
      pendingLinks.push({
        index: position,
        channelId: channel.id,
        url: item.url,
      });
    entries.push({
      gridId: grid.id,
      channelId: channel.id,
      linkId,
      region,
      verificationStatus: item.verificationStatus,
      position,
      isPrimary: position === primary,
    });
  }
  if (newChannels.length)
    await tx.telegramAdvertiserChannel.createMany({ data: newChannels });
  if (newLinks.length)
    await tx.telegramAdvertiserLink.createMany({ data: newLinks });
  for (const pending of pendingLinks)
    entries[pending.index].linkId = await saveLink(tx, scope, client.userId, {
      channelId: pending.channelId,
      url: pending.url,
    });
  await tx.telegramAdvertiserRegionalGridEntry.createMany({ data: entries });
  return tx.telegramAdvertiserRegionalGrid.findUniqueOrThrow({
    where: { id: grid.id },
    include: { entries: { orderBy: { position: 'asc' } } },
  });
}

export async function setRegionalGridPrimary(
  db: PrismaClient,
  client: Pick<Client, 'workspaceId' | 'advertiserId'>,
  gridId: string,
  channelId: string,
) {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<
      { id: string }[]
    >`SELECT "id" FROM "TelegramAdvertiserRegionalGrid" WHERE "id" = ${gridId} AND "workspaceId" = ${client.workspaceId} AND "advertiserId" = ${client.advertiserId} FOR UPDATE`;
    if (!locked.length) throw new NotFoundException('Regional grid not found');
    const selected = await tx.telegramAdvertiserRegionalGridEntry.findFirst({
      where: {
        gridId,
        channelId,
        channel: { archivedAt: null },
        link: { archivedAt: null },
      },
      select: { id: true },
    });
    if (!selected) throw new NotFoundException('Regional channel not found');
    await tx.telegramAdvertiserRegionalGridEntry.updateMany({
      where: { gridId, isPrimary: true },
      data: { isPrimary: false },
    });
    await tx.telegramAdvertiserRegionalGridEntry.update({
      where: { id: selected.id },
      data: { isPrimary: true },
    });
    return tx.telegramAdvertiserRegionalGrid.findUniqueOrThrow({
      where: { id: gridId },
      include: { entries: { orderBy: { position: 'asc' } } },
    });
  });
}
