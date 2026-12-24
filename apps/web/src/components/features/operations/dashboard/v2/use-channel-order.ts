"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { telegramChannelNetworksApi } from "@/lib/api";
import { networkKeys } from "@/lib/query-keys";
import { orderChannels } from "./channel-order";

/** How long a screen waits for the networks before it opens ordered by size alone. */
const NETWORKS_WAIT_MS = 3000;

/** Channels in the order of Today. `settling` until the order is final: rows must not jump under a finger. */
export function useChannelOrder<T extends { id: string; currentSubscribersCount?: number | null }>(channels: T[]) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), NETWORKS_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const networks = useQuery({ queryKey: networkKeys.options(), queryFn: telegramChannelNetworksApi.listOptions, staleTime: 5 * 60_000 });
  const ordered = useMemo(() => orderChannels(channels, networks.data ?? []), [channels, networks.data]);
  return { channels: ordered, settling: networks.isLoading && !waited };
}
