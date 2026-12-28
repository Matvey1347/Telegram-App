"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { telegramChannelNetworksApi } from "@/lib/api";
import { networkKeys } from "@/lib/query-keys";
import { orderChannels } from "./channel-order";

/** How long a screen waits for the networks before it opens ordered by size alone. */
const NETWORKS_WAIT_MS = 3000;

/**
 * Channels in the order of Today, for every screen that lists them. `settling` until the order is final.
 * The order a screen opened with stays until the next visit, whatever refreshes later: rows must not jump
 * under a finger. A channel that appears during the visit goes to the end.
 */
export function useChannelOrder<T extends { id: string; currentSubscribersCount?: number | null }>(channels: T[]) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), NETWORKS_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const networks = useQuery({ queryKey: networkKeys.options(), queryFn: telegramChannelNetworksApi.listOptions, staleTime: 5 * 60_000 });
  const settling = networks.isLoading && !waited;
  const [shown, setShown] = useState<readonly string[]>([]);
  const ordered = useMemo(() => {
    const place = new Map(shown.map((id, index) => [id, index]));
    const at = ({ id }: T) => place.get(id) ?? shown.length;
    return orderChannels(channels, networks.data ?? []).sort((a, b) => at(a) - at(b));
  }, [channels, networks.data, shown]);
  const added = settling ? [] : ordered.filter(({ id }) => !shown.includes(id));
  if (added.length) setShown([...shown, ...added.map(({ id }) => id)]);
  return { channels: ordered, settling, networks: networks.data };
}
