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
import {
  ensureChannelPrimary,
  lockLinkChannels,
} from './telegram-advertiser-primary-link';

export const linkSelect = {
  id: true,
  advertiserId: true,
  channelName: true,
  advertiserChannelId: true,
  name: true,
  verificationStatus: true,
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
    ...(row.verificationStatus === 'match' ||
    row.verificationStatus === 'unknown'
      ? { verification: row.verificationStatus }
      : {}),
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
    verificationStatus?: 'unknown' | null;
  } = {};
  if (input.channelId) {
    data.verificationStatus = null;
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
    data.verificationStatus = null;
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
      verificationStatus: true,
      channel: { select: { archivedAt: true } },
    },
  });
  await lockLinkChannels(db, [
    before?.advertiserChannelId,
    values.advertiserChannelId,
  ]);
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
    await ensureChannelPrimary(db, values.advertiserChannelId);
    return created.id;
  }
  const { archivedAt, advertiserChannelId } = before;
  if (before.verificationStatus && values.verificationStatus === null)
    values.verificationStatus = 'unknown';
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
  await ensureChannelPrimary(db, advertiserChannelId);
  await ensureChannelPrimary(db, values.advertiserChannelId);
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
    select: { id: true, advertiserChannelId: true },
  });
  const ids = found.map((link) => link.id);
  if (!ids.length) return 0;
  const channelIds = [
    ...new Set(found.flatMap((link) => link.advertiserChannelId ?? [])),
  ];
  await lockLinkChannels(tx, channelIds);
  await tx.$queryRaw`SELECT "id" FROM "TelegramAdvertiserLink" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
  const current = await tx.telegramAdvertiserLink.findMany({
    where: { id: { in: ids } },
    select: { id: true, advertiserChannelId: true },
  });
  if (
    current.length !== found.length ||
    current.some(
      (link) =>
        found.find((old) => old.id === link.id)?.advertiserChannelId !==
        link.advertiserChannelId,
    )
  )
    throw new ConflictException('Link changed; try again');
  const used = await tx.telegramAdSalePlacement.count({
    where: { advertiserLinkId: { in: ids } },
  });
  if (used) throw new ConflictException(CLIENT_LINK_USED);
  const { count } = await tx.telegramAdvertiserLink.deleteMany({
    where: { id: { in: ids } },
  });
  for (const id of channelIds) await ensureChannelPrimary(tx, id);
  return count;
}
