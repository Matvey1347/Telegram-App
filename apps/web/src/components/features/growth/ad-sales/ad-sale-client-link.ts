import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";
import { postLinks, sameLink } from "./v2/new-sale/post-link";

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

/** The own links after the window has put the publications on another day, which changes their keys. */
export function movedOwnLinks(choice: AdSaleClientLink, moves: { from: string; to: string }[]): AdSaleClientLink {
  return { ...choice, own: Object.fromEntries(moves.flatMap(({ from, to }) => choice.own[from] === undefined ? [] : [[to, choice.own[from]]])) };
}

/** What was really chosen: "no link" is the same as not having looked at the links at all. */
export const chosenLink = (choice: AdSaleClientLink | null | undefined) =>
  choice && (choice.linkId || Object.keys(choice.own).length) ? choice : null;

/** How many of the current publications have a link of their own. */
export function ownLinkCount(choice: AdSaleClientLink, placementKeys: string[]) {
  return placementKeys.filter((key) => ownLink(choice, key, placementKeys.length) !== undefined).length;
}

/** Who buys, and the link they gave. `mixed`: the publications that share the post have different links. */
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

/** What a creative is copied for. There is none for `mixed`: one post cannot carry different links. */
export const creativeKey = (client: CreativeClient) => `${client.advertiserId ?? ""}|${client.linkId ?? ""}`;

/** Why a post copied from a creative would advertise something other than the link the deal is paid for. */
export function creativeProblem(sale: {
  leads: boolean;
  postMode: "shared" | "individual" | "none";
  clientLink: AdSaleClientLink | null | undefined;
  selectedAdvertiserId: string | null;
  placements: Array<{ key: string; managedPostDraft?: PlacementManagedPostDraft | null }>;
}) {
  if (!sale.leads || sale.postMode === "none") return null;
  const keys = sale.placements.map((placement) => placement.key);
  for (const { key, managedPostDraft: post } of sale.placements) {
    if (!post?.promoId) continue;
    const client = creativeClient(sale.clientLink, sale.selectedAdvertiserId, sale.postMode === "individual" ? [key] : keys, keys.length);
    if (client.mixed) return "newSale.creativeMixedLinks" as const;
    if (post.creativeFor !== creativeKey(client) || (client.linkId && !post.creativeLink)) return "newSale.creativeStale" as const;
    const links = post.creativeLink ? postLinks(post) : [];
    if (links.length && !links.some((link) => sameLink(link, post.creativeLink!))) return "newSale.creativeLinkOpen" as const;
  }
  return null;
}
