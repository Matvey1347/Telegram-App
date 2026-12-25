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
 * The order a screen opened with stays until the next visit: rows must not jump under a finger.
 */
export function useChannelOrder<T extends { id: string; currentSubscribersCount?: number | null }>(channels: T[]) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), NETWORKS_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const networks = useQuery({ queryKey: networkKeys.options(), queryFn: telegramChannelNetworksApi.listOptions, staleTime: 5 * 60_000 });
  const settling = networks.isLoading && !waited;
  // A late or refreshed answer of the networks is for the next visit.
  const [opened, setOpened] = useState<typeof networks.data | null>(null);
  if (!settling && opened === null) setOpened(networks.data ?? []);
  const known = opened ?? networks.data;
  const ordered = useMemo(() => orderChannels(channels, known ?? []), [channels, known]);
  return { channels: ordered, settling };
}
