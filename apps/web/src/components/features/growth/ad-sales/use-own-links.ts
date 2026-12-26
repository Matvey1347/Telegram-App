import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { followOwnLinks, type AdSaleClientLink, type LinkedPlacement } from "./ad-sale-client-link";

/** Keeps the own links with their publications, whoever changes the days or the channels: the user or the window. */
export function useOwnLinks({ placements, channelIds, setClientLink }: {
  placements: readonly LinkedPlacement[]; channelIds: readonly string[]; setClientLink: Dispatch<SetStateAction<AdSaleClientLink | null>>;
}) {
  const known = useRef<readonly LinkedPlacement[]>([]);
  useEffect(() => {
    const before = known.current;
    // A channel left without a day waits for the next one; a channel that was taken off is forgotten.
    known.current = [...placements, ...before.filter(({ channelId }) => channelIds.includes(channelId) && !placements.some(item => item.channelId === channelId))];
    setClientLink(choice => choice && followOwnLinks(choice, before, placements, channelIds));
  }, [placements, channelIds, setClientLink]);
}
