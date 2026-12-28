import type { TelegramChannelNetworkOption } from "@telegram-system/shared";
import { ALL_CHANNELS, exactNetwork } from "@/lib/features/telegram/exact-network";


type Sized = { id: string; currentSubscribersCount?: number | null };

/**
 * Channels of one topic stand together, the largest topic and the largest channel first.
 * A topic is a network of the workspace. A channel in several networks belongs to the smallest
 * one: "psychology" says more about it than a network of almost every channel.
 */
export function orderChannels<T extends Sized>(channels: T[], networks: Pick<TelegramChannelNetworkOption, "id" | "channels">[]): T[] {
  const bySize = [...channels].sort((a, b) => (b.currentSubscribersCount ?? 0) - (a.currentSubscribersCount ?? 0));
  const shown = new Set(channels.map(({ id }) => id));
  const topics = networks
    .filter(({ id }) => id !== ALL_CHANNELS)
    .map((network) => network.channels.filter(({ id }) => shown.has(id)).map(({ id }) => id))
    .sort((a, b) => a.length - b.length);
  // Largest first, so a topic takes the place of its largest channel; the rest of the topic follows.
  const groups = new Map<unknown, T[]>();
  const alone: T[] = [];
  for (const channel of bySize) {
    const topic = topics.find((ids) => ids.includes(channel.id));
    if (!topic) alone.push(channel);
    else groups.set(topic, [...(groups.get(topic) ?? []), channel]);
  }
  return [...[...groups.values()].flat(), ...alone];
}

/** The name of the network made of exactly these channels, counting only the channels on the board. */
export const networkName = (
  channelIds: string[],
  boardIds: string[],
  networks: Pick<TelegramChannelNetworkOption, "id" | "name" | "channels">[],
) => exactNetwork(channelIds, boardIds, networks)?.name;
