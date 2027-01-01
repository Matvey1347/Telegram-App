import { useEffect } from "react";
import type { TelegramAdvertiserLink } from "@telegram-system/shared";
import { hasPost } from "@/components/features/telegram/post-choice/post-value";
import type { NewSale } from "./shared";

/**
 * A client with a single link needs no question: it is chosen the way a hand would do it on the post step, so the price
 * stays. A choice already made for this client, and a post already written without one, are left alone.
 */
export function useOnlyClientLink({ sale, links, enabled }: { sale: NewSale; links?: TelegramAdvertiserLink[]; enabled: boolean }) {
  const { leads, selectedAdvertiserId, clientLink, setClientLink, placements } = sale;
  const only = links?.length === 1 ? links[0] : undefined;
  const chosen = clientLink && (clientLink.manualFor !== undefined || clientLink.advertiserId === selectedAdvertiserId);
  const wanted = enabled && leads && selectedAdvertiserId && !chosen && !placements.some(item => item.telegramPostId || hasPost(item.managedPostDraft)) ? only : undefined;
  useEffect(() => {
    if (wanted && selectedAdvertiserId) setClientLink({ advertiserId: selectedAdvertiserId, linkId: wanted.id, label: wanted.channelName,
      urls: { [wanted.id]: wanted.url }, own: {}, fromPost: true });
  }, [wanted, selectedAdvertiserId, setClientLink]);
}
