import type { TelegramChannelNetworkOption } from "@telegram-system/shared";

/** The API's own network of every channel. The owner can take channels out of it, so its size says nothing. */
export const ALL_CHANNELS = "system-all";

/** The workspace's network made of exactly these channels, counting only the channels the screen knows. */
export function exactNetwork<T extends Pick<TelegramChannelNetworkOption, "id" | "channels">>(channelIds: string[], knownIds: string[], networks: T[]): T | undefined {
  const wanted = new Set(channelIds), known = new Set(knownIds);
  if (wanted.size < 2) return undefined;
  const same = networks.filter((network) => {
    const ids = network.channels.map(({ id }) => id).filter((id) => known.has(id));
    return ids.length === wanted.size && ids.every((id) => wanted.has(id));
  });
  // The owner's own network says more than the API's network of every channel.
  return same.find(({ id }) => id !== ALL_CHANNELS) ?? same[0];
}
