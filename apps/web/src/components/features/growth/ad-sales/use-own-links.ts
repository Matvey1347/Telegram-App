import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { followOwnLinks, type AdSaleClientLink, type LinkedPlacement } from "./ad-sale-client-link";

/** Keeps the own links with their publications, whoever changes the days or the channels: the user or the window. */
export function useOwnLinks({ placements, channelIds, setClientLink }: {
  placements: readonly LinkedPlacement[];
  /** Null while it is not known which channels the network has: nothing is forgotten until then. */
  channelIds: readonly string[] | null; setClientLink: Dispatch<SetStateAction<AdSaleClientLink | null>>;
}) {
  const known = useRef<readonly LinkedPlacement[]>([]);
  useEffect(() => {
    if (!channelIds) return;
    const before = known.current;
    known.current = placements;
    setClientLink(choice => choice && followOwnLinks(choice, before, placements, channelIds));
  }, [placements, channelIds, setClientLink]);
}
