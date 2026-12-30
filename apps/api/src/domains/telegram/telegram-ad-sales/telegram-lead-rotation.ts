import { linkUsage, type LinkPlacement } from './telegram-advertiser-link-usage';

type Channel = {
  id: string; title: string; photoUrl: string | null; leadUnitPrice: unknown;
  links: { id: string; url: string; archivedAt: Date | null; placements: LinkPlacement[] }[];
};
type Client = {
  id: string; displayName: string; telegramUsername: string | null; telegramPhotoUrl: string | null;
  totalSalesCount: number; leadUnitPrice: unknown; channels: Channel[];
};

/** A planned channel is always last; otherwise unused and longest unused come first. */
function rank(value: { lastUsedAt: string | null; plannedAt: string | null }) {
  return value.plannedAt ? Number.MAX_SAFE_INTEGER : value.lastUsedAt ? Date.parse(value.lastUsedAt) : 0;
}

export function rotationClients(clients: Client[], now: Date) {
  return clients.map(client => {
    const channels = client.channels.map(channel => {
      const placements = channel.links.flatMap(link => link.placements).filter(placement =>
        placement.status === 'SCHEDULED' || placement.status === 'PUBLISHED' || placement.status === 'COMPLETED');
      const usage = linkUsage(placements, now);
      const plannedAt = placements.filter(item => item.status === 'SCHEDULED' && !item.publishedAt && item.sale.status !== 'CANCELLED')
        .map(item => item.scheduledAt).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
      const link = channel.links.find(item => !item.archivedAt);
      return { id: channel.id, title: channel.title, photoUrl: channel.photoUrl, link: link ? { id: link.id, url: link.url } : null,
        lastUsedAt: usage.lastUsedAt?.toISOString() ?? null, plannedAt: plannedAt?.toISOString() ?? null };
    }).sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
    return { id: client.id, displayName: client.displayName, telegramUsername: client.telegramUsername,
      photoUrl: client.telegramPhotoUrl, totalSalesCount: client.totalSalesCount, channels,
      leadConfiguration: { hasChannel: channels.length > 0,
        hasPrice: Number(client.leadUnitPrice) > 0 || client.channels.some(channel => Number(channel.leadUnitPrice) > 0) } };
  }).sort((a, b) => (a.channels.length ? rank(a.channels[0]) : Number.MAX_SAFE_INTEGER) -
    (b.channels.length ? rank(b.channels[0]) : Number.MAX_SAFE_INTEGER) || a.displayName.localeCompare(b.displayName));
}
