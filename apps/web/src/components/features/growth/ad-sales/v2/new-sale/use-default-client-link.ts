import { useEffect } from "react";
import type { TelegramAdvertiserLink } from "@telegram-system/shared";
import { defaultClientLink } from "../../ad-sale-client-link";
import type { NewSale } from "./shared";

/**
 * Fills the client's link of a leads deal by itself, as the channel of step 1 implies it: the channel's link, or the
 * client's only link. A link chosen by hand (or one already there) is never replaced.
 */
export function useDefaultClientLink({ sale, links, enabled }: { sale: NewSale; links?: TelegramAdvertiserLink[]; enabled: boolean }) {
  const { leads, selectedAdvertiserId, clientLink, setClientLink } = sale;
  useEffect(() => {
    if (!enabled || !leads || !selectedAdvertiserId || !links?.length) return;
    if (clientLink && clientLink.advertiserId !== selectedAdvertiserId) return;
    if (!clientLink) {
      const only = links.length === 1 ? links[0] : undefined;
      if (only) setClientLink({ advertiserId: selectedAdvertiserId, linkId: only.id, channelId: only.channelId ?? undefined, label: only.channelName, own: {}, urls: { [only.id]: only.url } });
      return;
    }
    // The channel was picked on step 1 but the link was not known there: the manual choice is kept.
    const manual = clientLink.linkId || clientLink.manualFor !== undefined || clientLink.fromPost || Object.keys(clientLink.own).length;
    if (manual || !clientLink.channelId) return;
    const link = defaultClientLink(links, clientLink.channelId);
    if (!link) return;
    setClientLink({ ...clientLink, linkId: link.id, label: link.channelName, urls: { ...clientLink.urls, [link.id]: link.url } });
  }, [enabled, leads, selectedAdvertiserId, clientLink, links, setClientLink]);
}
