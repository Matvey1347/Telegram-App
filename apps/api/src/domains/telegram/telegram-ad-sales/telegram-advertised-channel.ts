import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramAdvertisedChannel } from '@telegram-system/shared';
import { linksIn } from './telegram-ad-post-links';
import { saleCardHandles } from './telegram-advertiser-link-rules';

type AdvertisedLink = {
  advertiserId: string;
  channelName: string;
  channel: { id: string; title: string; telegramChatId?: string | null } | null;
};
const titleOf = (link: AdvertisedLink) =>
  link.channel?.title ?? link.channelName;

const identitySelect = {
  telegramUsername: true,
  archivedAt: true,
  ownerMemberId: true,
  contacts: {
    where: { type: 'TELEGRAM_USERNAME' },
    select: { normalizedValue: true, identityState: true },
  },
  crmPeers: { select: { telegramUserId: true, username: true } },
} as const;
type Identity = {
  telegramUsername: string | null;
  archivedAt?: Date | null;
  ownerMemberId?: string | null;
  contacts: { normalizedValue: string; identityState: string }[];
  crmPeers: { telegramUserId: string; username: string | null }[];
};
function commonHandles(
  a: Identity | null | undefined,
  b: Identity | null | undefined,
) {
  if (!a || !b || a.archivedAt || b.archivedAt) return [];
  if (
    new Set([...a.crmPeers, ...b.crmPeers].map((peer) => peer.telegramUserId))
      .size > 1
  )
    return [];
  const right = new Set(saleCardHandles(b));
  return saleCardHandles(a).filter((handle) => right.has(handle));
}

/**
 * The client's channel a deal paid per request advertises, by placement: the link chosen in the deal,
 * or else a saved link of the client that stands in its post (#228). Worked out on every read, so deals
 * made before the link was saved show it too.
 */
async function readAdvertisedLinks(
  db: PrismaService,
  workspaceId: string,
  placementIds: string[],
  scope?: { ownerMemberId?: string },
  includeAllKinds = false,
  includeSelectedWithoutPost = false,
): Promise<Map<string, AdvertisedLink[]>> {
  if (!placementIds.length) return new Map();
  const placements = await db.telegramAdSalePlacement.findMany({
    where: {
      workspaceId,
      id: { in: placementIds },
      ...(!includeAllKinds ? { sale: { dealKind: 'LEADS' } } : {}),
    },
    select: {
      id: true,
      advertiserLinkId: true,
      creativeSnapshot: true,
      sale: {
        select: { advertiserId: true, advertiser: { select: identitySelect } },
      },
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
  const postUrls = [
    ...new Set(
      placements.flatMap((row) =>
        [row.managedPost, row.creativeSnapshot, row.telegramPost].flatMap(
          (source) => linksIn(source),
        ),
      ),
    ),
  ];
  // Archived links too: an older deal still leads to the channel the link belonged to.
  const links = await db.telegramAdvertiserLink.findMany({
    where: {
      workspaceId,
      OR: [
        { advertiserId: { in: advertisers } },
        { id: { in: placements.flatMap((row) => row.advertiserLinkId ?? []) } },
        { normalizedUrl: { in: postUrls } },
      ],
    },
    select: {
      id: true,
      advertiserId: true,
      normalizedUrl: true,
      channelName: true,
      channel: { select: { id: true, title: true, telegramChatId: true } },
      advertiser: { select: identitySelect },
    },
  });
  const allowed = (identity: Identity | null | undefined) =>
    Boolean(
      scope &&
      identity &&
      (!scope.ownerMemberId || identity.ownerMemberId === scope.ownerMemberId),
    );
  const possible = [
    ...new Set(
      placements.flatMap((placement) =>
        links.flatMap((link) =>
          link.advertiserId === placement.sale.advertiserId ||
          !allowed(placement.sale.advertiser) ||
          !allowed(link.advertiser)
            ? []
            : commonHandles(placement.sale.advertiser, link.advertiser),
        ),
      ),
    ),
  ];
  const peers = possible.length
    ? await db.telegramCrmPeer.findMany({
        where: {
          workspaceId,
          username: { in: possible, mode: 'insensitive' },
          contact: {
            archivedAt: null,
            ...(scope?.ownerMemberId
              ? { ownerMemberId: scope.ownerMemberId }
              : {}),
          },
        },
        select: { username: true, telegramUserId: true },
      })
    : [];
  const channels = new Map<string, AdvertisedLink[]>();
  for (const placement of placements) {
    const handles = new Set(
      placement.sale.advertiser
        ? saleCardHandles(placement.sale.advertiser)
        : [],
    );
    const ambiguous =
      new Set(
        peers
          .filter(
            (peer) => peer.username && handles.has(peer.username.toLowerCase()),
          )
          .map((peer) => peer.telegramUserId),
      ).size > 1;
    const own = links.filter(
      (link) =>
        link.advertiserId === placement.sale.advertiserId ||
        (!ambiguous &&
          allowed(placement.sale.advertiser) &&
          allowed(link.advertiser) &&
          commonHandles(placement.sale.advertiser, link.advertiser).length > 0),
    );
    let matched: typeof links = [];
    const post = (row: { workspaceId: string } | null) =>
      row?.workspaceId === workspaceId
        ? { ...row, workspaceId: undefined }
        : null;
    // The post as it is now; the deal's short copy and the Telegram message only without it.
    const current = post(placement.managedPost);
    for (const source of current
      ? [current]
      : [placement.creativeSnapshot, post(placement.telegramPost)]) {
      const inPost = new Set(linksIn(source));
      // The selected link can belong to another card, but it must still be in the post.
      const candidates = own.filter((link) => inPost.has(link.normalizedUrl));
      const selected = links.filter(
        (link) =>
          link.id === placement.advertiserLinkId &&
          inPost.has(link.normalizedUrl),
      );
      const primaryUrls = new Set(
        candidates
          .filter((link) => link.advertiserId === placement.sale.advertiserId)
          .map((link) => link.normalizedUrl),
      );
      const preferred = candidates.filter(
        (link) =>
          link.advertiserId === placement.sale.advertiserId ||
          !primaryUrls.has(link.normalizedUrl),
      );
      matched = selected.length
        ? selected
        : preferred.filter((link) => {
            const sameUrl = preferred.filter(
              (other) => other.normalizedUrl === link.normalizedUrl,
            );
            return (
              new Set(
                sameUrl.map((other) =>
                  other.channel?.telegramChatId
                    ? `chat:${other.channel.telegramChatId}`
                    : (other.channel?.id ??
                      `${other.advertiserId}:${other.channelName}`),
                ),
              ).size === 1
            );
          });
      if (matched.length) break;
    }
    if (
      !matched.length &&
      includeSelectedWithoutPost &&
      scope &&
      !placement.managedPost &&
      !placement.telegramPost &&
      !placement.creativeSnapshot
    ) {
      matched = own.filter((link) => link.id === placement.advertiserLinkId);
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
  options?: {
    scope?: { ownerMemberId?: string };
    includePhotos?: boolean;
    includeAllKinds?: boolean;
    includeSelectedWithoutPost?: boolean;
  },
): Promise<TelegramAdvertisedChannel[]> {
  const links = await readAdvertisedLinks(
    db,
    workspaceId,
    placementIds,
    options?.scope,
    options?.includeAllKinds,
    options?.includeSelectedWithoutPost,
  );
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
      const key = link.channel?.telegramChatId
        ? `chat:${link.channel.telegramChatId}`
        : `${link.advertiserId}\u0000${id ? `id:${id}` : `title:${title}`}`;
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
  const photos =
    ids.length && options?.includePhotos !== false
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
