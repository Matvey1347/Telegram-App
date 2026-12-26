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

export type LinkedPlacement = { key: string; channelId: string };

/**
 * The own links after the days or the channels have changed. A new publication takes the link all the previous ones of
 * its channel had, also when the last day was taken off first; when they differ, or the channel is gone, it is forgotten.
 */
export function followOwnLinks(
  choice: AdSaleClientLink,
  before: readonly LinkedPlacement[],
  after: readonly LinkedPlacement[],
  channelIds: readonly string[],
): AdSaleClientLink {
  const old = Object.entries(choice.own);
  if (!old.length) return choice;
  const own: Record<string, string> = {};
  for (const { key, channelId } of after) {
    const [first, ...rest] = before.filter((item) => item.channelId === channelId);
    const moved = !first || before.some((item) => item.key === key) || rest.some((item) => choice.own[item.key] !== choice.own[first.key])
      ? undefined : choice.own[first.key];
    const link = choice.own[key] ?? moved;
    if (link !== undefined) own[key] = link;
  }
  for (const { key, channelId } of before)
    if (choice.own[key] !== undefined && channelIds.includes(channelId) && !after.some((item) => item.channelId === channelId)) own[key] = choice.own[key];
  return old.length === Object.keys(own).length && old.every(([key, link]) => own[key] === link) ? choice : { ...choice, own };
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
