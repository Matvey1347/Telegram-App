import { normalizeClientLink } from '@telegram-system/shared';
import { saleCardHandles } from './telegram-advertiser-link-rules';
import {
  compareByFreshness,
  linkUsage,
  type LinkPlacement,
} from './telegram-advertiser-link-usage';

type Channel = {
  id: string;
  title: string;
  photoUrl: string | null;
  telegramChatId?: string | null;
  leadUnitPrice: unknown;
  links: {
    id: string;
    url: string;
    normalizedUrl?: string;
    archivedAt: Date | null;
    placements: LinkPlacement[];
  }[];
};
type Client = {
  id: string;
  displayName: string;
  telegramUsername: string | null;
  telegramPhotoUrl: string | null;
  totalSalesCount: number;
  contacts?: { normalizedValue: string; identityState: string }[];
  crmPeers?: { username: string | null; telegramUserId: string | null }[];
  leadUnitPrice: unknown;
  channels: Channel[];
};

/** A planned channel is always last; otherwise unused and longest unused come first. */
function rank(value: { lastUsedAt: string | null; plannedAt: string | null }) {
  return value.plannedAt
    ? Number.MAX_SAFE_INTEGER
    : value.lastUsedAt
      ? Date.parse(value.lastUsedAt)
      : 0;
}

export const rotationHandles = (
  client: Pick<Client, 'telegramUsername' | 'contacts' | 'crmPeers'>,
) =>
  saleCardHandles({
    telegramUsername: client.telegramUsername,
    contacts: client.contacts ?? [],
    crmPeers: client.crmPeers ?? [],
  });
const channelKeys = (channel: Channel) => [
  ...(channel.telegramChatId ? [`chat:${channel.telegramChatId}`] : []),
  ...channel.links.flatMap((link) => {
    const url = link.normalizedUrl || normalizeClientLink(link.url);
    return url ? [`url:${url}`] : [];
  }),
];

export function rotationClients(
  clients: Client[],
  now: Date,
  historyClients: Client[] = clients,
) {
  const groups = new Map<string, Client[]>();
  for (const client of historyClients)
    for (const handle of rotationHandles(client))
      groups.set(handle, [...(groups.get(handle) ?? []), client]);
  const history = new Map<string, Map<string, LinkPlacement[]>>();
  for (const [handle, group] of groups) {
    const peerIds = new Set(
      group.flatMap((client) =>
        (client.crmPeers ?? []).flatMap((peer) =>
          peer.telegramUserId ? [peer.telegramUserId] : [],
        ),
      ),
    );
    if (peerIds.size > 1) continue;
    const channels = new Map<string, LinkPlacement[]>();
    for (const client of group)
      for (const channel of client.channels)
        for (const key of channelKeys(channel))
          channels.set(key, [
            ...(channels.get(key) ?? []),
            ...channel.links.flatMap((link) => link.placements),
          ]);
    history.set(handle, channels);
  }
  return clients
    .map((client) => {
      const channels = client.channels
        .map((channel) => {
          const placements = channel.links
            .flatMap((link) => link.placements)
            .filter(
              (placement) =>
                placement.status === 'SCHEDULED' ||
                placement.status === 'PUBLISHED' ||
                placement.status === 'COMPLETED',
            );
          const related = rotationHandles(client).flatMap((handle) =>
            channelKeys(channel).flatMap(
              (key) => history.get(handle)?.get(key) ?? [],
            ),
          );
          const allPlacements = [
            ...new Set([...placements, ...related]),
          ].filter(
            (item) =>
              item.status === 'SCHEDULED' ||
              item.status === 'PUBLISHED' ||
              item.status === 'COMPLETED',
          );
          const usage = linkUsage(allPlacements, now);
          const plannedAt =
            allPlacements
              .filter(
                (item) =>
                  item.status === 'SCHEDULED' &&
                  !item.publishedAt &&
                  item.sale.status !== 'CANCELLED',
              )
              .map((item) => item.scheduledAt)
              .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
          const link = channel.links
            .filter((item) => !item.archivedAt)
            .sort((a, b) =>
              compareByFreshness(
                linkUsage(a.placements, now),
                linkUsage(b.placements, now),
              ),
            )[0];
          return {
            id: channel.id,
            title: channel.title,
            photoUrl: channel.photoUrl,
            link: link ? { id: link.id, url: link.url } : null,
            lastUsedAt: usage.lastUsedAt?.toISOString() ?? null,
            plannedAt: plannedAt?.toISOString() ?? null,
          };
        })
        .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
      return {
        id: client.id,
        displayName: client.displayName,
        telegramUsername: client.telegramUsername,
        photoUrl: client.telegramPhotoUrl,
        totalSalesCount: client.totalSalesCount,
        channels,
        leadConfiguration: {
          hasChannel: channels.length > 0,
          hasPrice:
            Number(client.leadUnitPrice) > 0 ||
            client.channels.some(
              (channel) => Number(channel.leadUnitPrice) > 0,
            ),
        },
      };
    })
    .sort(
      (a, b) =>
        (a.channels.length ? rank(a.channels[0]) : Number.MAX_SAFE_INTEGER) -
          (b.channels.length ? rank(b.channels[0]) : Number.MAX_SAFE_INTEGER) ||
        a.displayName.localeCompare(b.displayName),
    );
}
