"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useQuery } from "@tanstack/react-query";
import { telegramChannelNetworksApi, withFreshApiReads, type TelegramChannel } from "@/lib/api";
import { networkKeys } from "@/lib/query-keys";

type Selection = {
  leads: boolean;
  setLeads: (leads: boolean) => void;
  draftId: string | null;
  channelSelectionMode: "network" | "channels";
  setChannelSelectionMode: Dispatch<SetStateAction<"network" | "channels">>;
  selectedNetworkId: string;
  selectedChannelIds: string[];
  setSelectedChannelIds: Dispatch<SetStateAction<string[]>>;
  /** The channel of the calendar place the window was opened from. */
  slotChannelId?: string | null;
};

/**
 * A deal switched to «Залив» by hand starts with the channels of the network marked for lead deals.
 * The one channel a calendar place put there grows to that network if it belongs to it.
 * Channels chosen by hand or by a restored draft stay as they are.
 */
export function useLeadsDefaultChannels(selection: Selection, channels: TelegramChannel[]) {
  const { leads, setLeads, draftId, channelSelectionMode, setChannelSelectionMode, selectedNetworkId,
    selectedChannelIds, setSelectedChannelIds, slotChannelId } = selection;
  // The draft that waits for the answer; another draft never gets its channels.
  const [waiting, setWaiting] = useState<{ draftId: string | null } | null>(null);
  const filled = useRef("");
  const untouched = !selectedNetworkId && (!selectedChannelIds.length
    || selectedChannelIds.length === 1 && selectedChannelIds[0] === slotChannelId);
  // Read anew for every choice: the mark may have been set on another device, and the list the window has is kept for a day.
  const networks = useQuery({
    queryKey: networkKeys.options(),
    queryFn: () => withFreshApiReads(telegramChannelNetworksApi.listOptions),
    enabled: waiting !== null,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const { data, isFetching, isError } = networks;

  useEffect(() => {
    if (!waiting || !leads || isFetching || !channels.length || !(data || isError)) return;
    const network = isError ? undefined : data?.find((option) => option.isDefaultForLeads);
    const members = new Set(network?.channels.map((channel) => channel.id));
    const ids = waiting.draftId === draftId && untouched && (!selectedChannelIds.length || members.has(selectedChannelIds[0]))
      ? channels.filter((channel) => members.has(channel.id)).map((channel) => channel.id) : [];
    // The answer comes after the choice of the deal kind.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWaiting(null);
    if (!ids.length) return;
    filled.current = ids.join();
    setChannelSelectionMode("channels");
    setSelectedChannelIds(ids);
  }, [waiting, leads, data, isFetching, isError, channels, draftId, untouched, selectedChannelIds, setChannelSelectionMode, setSelectedChannelIds]);

  return (next: boolean) => {
    if (next === leads) return;
    setWaiting(next && untouched ? { draftId } : null);
    // What the window filled in for a lead deal does not stay in another kind of deal.
    if (!next && channelSelectionMode === "channels" && filled.current && selectedChannelIds.join() === filled.current)
      setSelectedChannelIds(slotChannelId && selectedChannelIds.includes(slotChannelId) ? [slotChannelId] : []);
    setLeads(next);
  };
}
