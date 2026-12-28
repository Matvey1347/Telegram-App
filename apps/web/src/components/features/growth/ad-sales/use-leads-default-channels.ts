"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";

type Selection = {
  leads: boolean;
  setLeads: (leads: boolean) => void;
  draftId: string | null;
  channelSelectionMode: "network" | "channels";
  setChannelSelectionMode: Dispatch<SetStateAction<"network" | "channels">>;
  selectedNetworkId: string;
  selectedChannelIds: string[];
  setSelectedChannelIds: Dispatch<SetStateAction<string[]>>;
};

/**
 * A deal switched to «Залив» by hand starts with the channels of the network marked for lead deals.
 * Channels chosen by hand, by a slot or by a restored draft stay as they are.
 */
export function useLeadsDefaultChannels(
  selection: Selection,
  networks: TelegramChannelNetwork[],
  channels: TelegramChannel[],
) {
  const { leads, setLeads, draftId, channelSelectionMode, setChannelSelectionMode, selectedNetworkId,
    selectedChannelIds, setSelectedChannelIds } = selection;
  // The draft that waits for the networks to load; another draft never gets its channels.
  const [waiting, setWaiting] = useState<{ draftId: string | null } | null>(null);
  const filled = useRef("");
  const untouched = !selectedNetworkId && !selectedChannelIds.length;

  useEffect(() => {
    if (!waiting || !leads || !networks.length) return;
    const network = networks.find((option) => option.isDefaultForLeads);
    const members = new Set(network?.channels.map((channel) => channel.id));
    const ids = waiting.draftId === draftId && untouched
      ? channels.filter((channel) => members.has(channel.id)).map((channel) => channel.id) : [];
    // The networks may arrive after the choice of the deal kind.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWaiting(null);
    if (!ids.length) return;
    filled.current = ids.join();
    setChannelSelectionMode("channels");
    setSelectedChannelIds(ids);
  }, [waiting, leads, networks, channels, draftId, untouched, setChannelSelectionMode, setSelectedChannelIds]);

  return (next: boolean) => {
    if (next === leads) return;
    setWaiting(next && untouched ? { draftId } : null);
    // What the window filled in for a lead deal does not stay in another kind of deal.
    if (!next && channelSelectionMode === "channels" && filled.current && selectedChannelIds.join() === filled.current)
      setSelectedChannelIds([]);
    setLeads(next);
  };
}
