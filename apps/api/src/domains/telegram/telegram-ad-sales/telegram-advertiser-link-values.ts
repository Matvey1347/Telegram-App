import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CLIENT_LINK_USED,
  normalizeClientLink,
  type TelegramAdvertiserLink,
  type TelegramAdvertiserLinkInput,
} from '@telegram-system/shared';
import { linkUsage } from './telegram-advertiser-link-usage';

export const linkSelect = {
  id: true,
  advertiserId: true,
  channelName: true,
  advertiserChannelId: true,
  name: true,
  addedOn: true,
  url: true,
  archivedAt: true,
  channel: {
    select: {
      title: true,
      primaryLinkId: true,
      primaryLink: {
        select: { id: true, archivedAt: true, advertiserChannelId: true },
      },
      links: {
        where: { archivedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 1,
        select: { id: true },
      },
    },
  },
  placements: {
    select: {
      status: true,
      scheduledAt: true,
      publishedAt: true,
      sale: { select: { status: true } },
    },
  },
} satisfies Prisma.TelegramAdvertiserLinkSelect;

type LinkRow = Prisma.TelegramAdvertiserLinkGetPayload<{
  select: typeof linkSelect;
}>;

/** In use: neither the link nor the channel it belongs to is archived. */
export const liveLink = {
  archivedAt: null,
  OR: [{ advertiserChannelId: null }, { channel: { archivedAt: null } }],
} satisfies Prisma.TelegramAdvertiserLinkWhereInput;

export function presentLink(row: LinkRow, now: Date): TelegramAdvertiserLink {
  const usage = linkUsage(row.placements, now);
  return {
    id: row.id,
    advertiserId: row.advertiserId,
    channelName: row.channel?.title ?? row.channelName,
    channelId: row.advertiserChannelId,
    name: row.name,
    isPrimary: Boolean(
      !row.archivedAt &&
      row.channel &&
      row.id ===
        (row.channel.primaryLink &&
        !row.channel.primaryLink.archivedAt &&
        row.channel.primaryLink.advertiserChannelId === row.advertiserChannelId
          ? row.channel.primaryLink.id
          : row.channel.links[0]?.id),
    ),
    addedOn: row.addedOn.toISOString().slice(0, 10),
    url: row.url,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    lastUsedAt: usage.lastUsedAt?.toISOString() ?? null,
    plannedAt: usage.plannedAt?.toISOString() ?? null,
  };
}

export function channelTitle(value: string | undefined) {
  const title = value?.trim();
  if (!title) throw new BadRequestException('Channel name is required');
  return title;
}

type Client = { workspaceId: string; advertiserId: string };

/** What a request changes; a chosen channel must be a live one of this client. */
export async function linkValues(
  db: Prisma.TransactionClient,
  client: Client,
  input: Partial<TelegramAdvertiserLinkInput>,
) {
  const data: {
    channelName?: string;
    advertiserChannelId?: string;
    name?: string | null;
    url?: string;
    normalizedUrl?: string;
    addedOn?: Date;
  } = {};
  if (input.channelId) {
    const channel = await db.telegramAdvertiserChannel.findFirst({
      where: { id: input.channelId, ...client, archivedAt: null },
      select: { title: true },
    });
    if (!channel) throw new NotFoundException('Channel not found');
    data.advertiserChannelId = input.channelId;
    data.channelName = channel.title;
  } else if (input.channelName !== undefined)
    data.channelName = channelTitle(input.channelName);
  if (input.name !== undefined) data.name = input.name?.trim() || null;
  if (input.url !== undefined) {
    const normalizedUrl = normalizeClientLink(input.url);
    if (!normalizedUrl) throw new BadRequestException('This is not a link');
    data.url = input.url.trim();
    data.normalizedUrl = normalizedUrl;
  }
  if (input.addedOn !== undefined) data.addedOn = new Date(input.addedOn);
  return data;
}

export const duplicateLink = () =>
  new ConflictException('This client already has this link');

export const linkError = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002'
    ? duplicateLink()
    : error;

/** Stops a link that is already in a live channel before its name is asked for. */
export async function refuseSavedLink(
  db: Prisma.TransactionClient,
  client: Client,
  url: string,
) {
  const normalizedUrl = normalizeClientLink(url);
  if (!normalizedUrl) throw new BadRequestException('This is not a link');
  const saved = await db.telegramAdvertiserLink.findFirst({
    where: {
      ...client,
      normalizedUrl,
      archivedAt: null,
      channel: { archivedAt: null },
    },
    select: { id: true },
  });
  if (saved) throw duplicateLink();
}

/**
 * Adds a link. One the client had before comes back with its history, and one
 * saved before channels moves into the channel it is now added to.
 */
export async function saveLink(
  db: Prisma.TransactionClient,
  client: Client,
  userId: string,
  input: TelegramAdvertiserLinkInput,
) {
  const values = await linkValues(db, client, input);
  const { normalizedUrl = '', url = '' } = values;
  const channelName = channelTitle(values.channelName);
  const today = new Date(new Date().toISOString().slice(0, 10));
  const before = await db.telegramAdvertiserLink.findFirst({
    where: { ...client, normalizedUrl },
    select: {
      id: true,
      archivedAt: true,
      advertiserChannelId: true,
      channel: { select: { archivedAt: true } },
    },
  });
  if (!before) {
    const created = await db.telegramAdvertiserLink.create({
      data: {
        ...values,
        ...client,
        channelName,
        url,
        normalizedUrl,
        addedOn: values.addedOn ?? today,
        createdByUserId: userId,
      },
      select: { id: true },
    });
    return created.id;
  }
  const { archivedAt, advertiserChannelId } = before;
  const gone = Boolean(archivedAt || before.channel?.archivedAt);
  if (!gone && (advertiserChannelId || !input.channelId)) throw duplicateLink();
  const { count } = await db.telegramAdvertiserLink.updateMany({
    // Only as it was just read: the second of two equal requests is a duplicate.
    where: { id: before.id, archivedAt, advertiserChannelId },
    data: {
      ...values,
      addedOn: values.addedOn ?? (gone ? today : undefined),
      archivedAt: null,
      advertiserChannelId:
        values.advertiserChannelId ??
        (before.channel?.archivedAt ? null : advertiserChannelId),
    },
  });
  if (!count) throw duplicateLink();
  return before.id;
}

/**
 * Deletes links no deal ever had. One used link keeps them all: deleting it
 * would take the link off its placements. The links stay locked, so no deal
 * takes one while it is being deleted.
 */
export async function deleteUnusedLinks(
  tx: Prisma.TransactionClient,
  where: Prisma.TelegramAdvertiserLinkWhereInput,
) {
  const found = await tx.telegramAdvertiserLink.findMany({
    where,
    select: { id: true },
  });
  const ids = found.map((link) => link.id);
  if (!ids.length) return 0;
  await tx.$queryRaw`SELECT "id" FROM "TelegramAdvertiserLink" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
  const used = await tx.telegramAdSalePlacement.count({
    where: { advertiserLinkId: { in: ids } },
  });
  if (used) throw new ConflictException(CLIENT_LINK_USED);
  const { count } = await tx.telegramAdvertiserLink.deleteMany({
    where: { id: { in: ids } },
  });
  return count;
}
