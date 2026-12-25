/** The client's link a leads deal advertises, chosen for one client. */
export type AdSaleClientLink = {
  advertiserId: string;
  linkId: string;
  /** The client's channel of `linkId`, for the review. */
  label: string;
  /** Placements with a link of their own by placement key; "" is no link. */
  own: Record<string, string>;
};

// The separate-link switch exists only for several publications, so only then does an override count.
const ownLink = (choice: AdSaleClientLink, placementKey: string, placements: number) =>
  placements > 1 ? choice.own[placementKey] : undefined;

/** The link a placement is sent with; a choice made for another client never counts. */
export function placementLinkId(
  choice: AdSaleClientLink | null | undefined,
  advertiserId: string | null,
  placementKey: string,
  placements: number,
) {
  if (!choice || choice.advertiserId !== advertiserId) return undefined;
  return (ownLink(choice, placementKey, placements) ?? choice.linkId) || undefined;
}

/** How many of the current publications have a link of their own. */
export function ownLinkCount(choice: AdSaleClientLink, placementKeys: string[]) {
  return placementKeys.filter((key) => ownLink(choice, key, placementKeys.length) !== undefined).length;
}

/** Who buys, and the link they gave: `mixed` is a shared post for publications with different links. */
export type CreativeClient = { advertiserId: string | null; linkId?: string; mixed?: boolean };

/** The client of the publications that share one post. */
export function creativeClient(
  choice: AdSaleClientLink | null | undefined,
  advertiserId: string | null,
  postKeys: string[],
  placements: number,
): CreativeClient {
  const ids = new Set(postKeys.map((key) => placementLinkId(choice, advertiserId, key, placements)));
  const [linkId] = ids;
  return { advertiserId, linkId: ids.size === 1 ? linkId : undefined, mixed: ids.size > 1 };
}

export const creativeKey = (client: CreativeClient) =>
  `${client.advertiserId ?? ""}|${client.mixed ? "mixed" : (client.linkId ?? "")}`;

/** A post copied from a creative for another buyer or link would advertise the wrong one. */
export function hasStaleCreative(sale: {
  leads: boolean;
  postMode: "shared" | "individual" | "none";
  clientLink: AdSaleClientLink | null | undefined;
  selectedAdvertiserId: string | null;
  placements: Array<{ key: string; managedPostDraft?: { promoId?: string; creativeFor?: string } | null }>;
}) {
  if (!sale.leads || sale.postMode === "none") return false;
  const keys = sale.placements.map((placement) => placement.key);
  return sale.placements.some(({ key, managedPostDraft: post }) => {
    if (!post?.promoId) return false;
    const client = creativeClient(sale.clientLink, sale.selectedAdvertiserId, sale.postMode === "individual" ? [key] : keys, keys.length);
    return post.creativeFor !== creativeKey(client);
  });
}
