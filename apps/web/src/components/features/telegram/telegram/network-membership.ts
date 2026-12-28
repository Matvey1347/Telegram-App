import { telegramChannelNetworksApi, telegramChannelsApi, type TelegramChannelNetwork, type UpdateTelegramChannelNetworkPayload } from "@/lib/api";
import { withFreshApiReads } from "@/lib/http/api-client";

/** What the API stores: the members, or for the "All" network the channels left out of it. */
export const storedChannelIds = (network: Pick<TelegramChannelNetwork, "isSystem" | "excludedTelegramChannelIds" | "channels">) =>
  network.isSystem ? network.excludedTelegramChannelIds ?? [] : network.channels.map((channel) => channel.id);

/**
 * The API replaces the whole channel list, and the network on the screen can be a day old.
 * So only what this person added and removed is applied, to the list as it is now:
 * a channel that somebody else added meanwhile stays.
 */
export async function reconcileNetworkUpdate(shown: TelegramChannelNetwork, payload: UpdateTelegramChannelNetworkPayload): Promise<UpdateTelegramChannelNetworkPayload> {
  const field = shown.isSystem ? "excludedTelegramChannelIds" : "telegramChannelIds";
  const next = payload[field];
  if (!next) return payload;
  const before = storedChannelIds(shown);
  const added = next.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !next.includes(id));
  if (!shown.isSystem && !added.length && !removed.length) {
    // Only the name, icon or description changed: leave the channels alone.
    return { ...payload, [field]: undefined };
  }
  // Fresh: the API keeps a member's reads for a minute, and another member's save does not clear them.
  const [current, active] = await withFreshApiReads(() => Promise.all([
    telegramChannelNetworksApi.get(shown.id),
    shown.isSystem ? telegramChannelsApi.select({ owned: true }) : null,
  ]));
  // Excluded channels must be active, so one archived since then is left out; members may be archived.
  const kept = storedChannelIds(current).filter((id) => !removed.includes(id) && (!active || active.some((channel) => channel.id === id)));
  return { ...payload, [field]: [...new Set([...kept, ...added])] };
}
