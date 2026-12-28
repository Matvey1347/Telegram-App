import type { PrismaService } from '../../../prisma/prisma.service';
import { normalizeClientLink } from '@telegram-system/shared';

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

/**
 * The client's channel a deal paid per request advertises, by placement: the link chosen in the deal,
 * or else a saved link of the client that stands in its post (#228). Worked out on every read, so deals
 * made before the link was saved show it too.
 */
export async function readAdvertisedChannels(
  db: PrismaService,
  workspaceId: string,
  placementIds: string[],
): Promise<Map<string, string>> {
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
      channel: { select: { title: true } },
    },
  });
  const channels = new Map<string, string>();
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
    const titles = new Set(
      matched.map((link) => link.channel?.title ?? link.channelName),
    );
    if (titles.size) channels.set(placement.id, [...titles].join(', '));
  }
  return channels;
}
