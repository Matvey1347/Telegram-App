import type { PrismaService } from '../../../prisma/prisma.service';
import {
  normalizeClientLink,
  type TelegramAdvertisedChannel,
} from '@telegram-system/shared';

const LINK =
  /(?:https?:\/\/|tg:\/\/|(?<![\w./-])(?:t|telegram)\.me\/)[^\s"'<>()[\]*|`\\]+/gi;

/** Every link written anywhere in a post: its text, its buttons, its text links. */
function linksIn(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string')
    for (const [url] of value.matchAll(LINK)) {
      // `__link__` and `~~link~~` are formatting; a single `_` belongs to an invite hash.
      const link = normalizeClientLink(
        url.replace(/(?:__|~~|[.,!?;:»”])+$/, ''),
      );
      if (link) found.push(link);
    }
  else if (value && typeof value === 'object')
    for (const item of Object.values(value)) linksIn(item, found);
  return found;
}

type AdvertisedLink = {
  advertiserId: string;
  channelName: string;
  channel: { id: string; title: string } | null;
};
const titleOf = (link: AdvertisedLink) =>
  link.channel?.title ?? link.channelName;

/**
 * The client's channel a deal paid per request advertises, by placement: the link chosen in the deal,
 * or else a saved link of the client that stands in its post (#228). Worked out on every read, so deals
 * made before the link was saved show it too.
 */
async function readAdvertisedLinks(
  db: PrismaService,
  workspaceId: string,
  placementIds: string[],
): Promise<Map<string, AdvertisedLink[]>> {
  if (!placementIds.length) return new Map();
  const placements = await db.telegramAdSalePlacement.findMany({
    where: {
      workspaceId,
      id: { in: placementIds },
      sale: { dealKind: 'LEADS' },
    },
    select: {
      id: true,
      advertiserLinkId: true,
      creativeSnapshot: true,
      sale: { select: { advertiserId: true } },
      managedPost: {
        select: { workspaceId: true, text: true, buttonRows: true },
      },
      telegramPost: {
        select: { workspaceId: true, text: true, rawMessage: true },
      },
    },
  });
  const advertisers = [
    ...new Set(placements.flatMap((row) => row.sale.advertiserId ?? [])),
  ];
  if (!advertisers.length) return new Map();
  // Archived links too: an older deal still leads to the channel the link belonged to.
  const links = await db.telegramAdvertiserLink.findMany({
    where: { workspaceId, advertiserId: { in: advertisers } },
    select: {
      id: true,
      advertiserId: true,
      normalizedUrl: true,
      channelName: true,
      channel: { select: { id: true, title: true } },
    },
  });
  const channels = new Map<string, AdvertisedLink[]>();
  for (const placement of placements) {
    const own = links.filter(
      (link) => link.advertiserId === placement.sale.advertiserId,
    );
    let matched = own.filter((link) => link.id === placement.advertiserLinkId);
    const post = (row: { workspaceId: string } | null) =>
      row?.workspaceId === workspaceId
        ? { ...row, workspaceId: undefined }
        : null;
    // The post as it is now; the deal's short copy and the Telegram message only without it.
    const current = post(placement.managedPost);
    for (const source of current
      ? [current]
      : [placement.creativeSnapshot, post(placement.telegramPost)]) {
      if (matched.length) break;
      const inPost = new Set(linksIn(source));
      matched = own.filter((link) => inPost.has(link.normalizedUrl));
    }
    if (matched.length) channels.set(placement.id, matched);
  }
  return channels;
}

/**
 * Advertised channels with their pictures, grouped within each client. Each is listed once:
 * a picture may be stored as a whole data URL, too heavy to repeat for every placement.
 */
export async function readDealAdvertisedChannels(
  db: PrismaService,
  workspaceId: string,
  placementIds: string[],
): Promise<TelegramAdvertisedChannel[]> {
  const links = await readAdvertisedLinks(db, workspaceId, placementIds);
  const found = new Map<string, TelegramAdvertisedChannel & { id?: string }>();
  const candidates = new Map<string, Set<string>>();
  for (const matched of links.values())
    for (const link of matched) {
      if (!link.channel) continue;
      const key = `${link.advertiserId}\u0000${titleOf(link)}`;
      const ids = candidates.get(key) ?? new Set<string>();
      ids.add(link.channel.id);
      candidates.set(key, ids);
    }
  for (const [placementId, matched] of links)
    for (const link of matched) {
      // An older link has only the name: it is the same channel as a newer link names.
      const title = titleOf(link);
      const titleKey = `${link.advertiserId}\u0000${title}`;
      const ids = candidates.get(titleKey);
      const id =
        link.channel?.id ?? (ids?.size === 1 ? [...ids][0] : undefined);
      const key = `${link.advertiserId}\u0000${id ? `id:${id}` : `title:${title}`}`;
      const channel = found.get(key) ?? {
        title,
        photoUrl: null,
        placementIds: [],
      };
      if (!channel.placementIds.includes(placementId))
        channel.placementIds.push(placementId);
      channel.id ??= id;
      found.set(key, channel);
    }
  const ids = [...found.values()].flatMap((channel) => channel.id ?? []);
  const photos = ids.length
    ? await db.telegramAdvertiserChannel.findMany({
        where: { workspaceId, id: { in: ids } },
        select: {
          id: true,
          photoUrl: true,
          telegramChannel: { select: { workspaceId: true, photoUrl: true } },
        },
      })
    : [];
  return [...found.values()].map(({ id, ...channel }) => {
    const row = photos.find((photo) => photo.id === id);
    const own =
      row?.telegramChannel?.workspaceId === workspaceId
        ? row.telegramChannel.photoUrl
        : null;
    return {
      ...channel,
      photoUrl: row?.photoUrl ?? own,
      ...(id ? { channelId: id } : {}),
    };
  });
}
