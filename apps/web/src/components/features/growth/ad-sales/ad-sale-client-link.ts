import type { TelegramAdvertiserLink } from "@telegram-system/shared";
import { placementKey } from "./ad-sale-placement-draft";
import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";
import { postLeadsTo } from "./v2/new-sale/post-link";

/** The client's link a leads deal advertises, chosen for one client. */
export type AdSaleClientLink = {
  advertiserId: string;
  linkId: string;
  /** Client channel selected before a link exists. */
  channelId?: string;
  /** Destinations chosen on the post step follow the placement across post sources. */
  urls?: Record<string, string>;
  /** Before the buyer has a CRM ID, bind manual URLs to the entered contact. */
  manualFor?: string;
  fromPost?: boolean;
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
 * its channel had; when they differ, or the channel is gone, it is forgotten. The link of a channel left without a day
 * waits for the next one under its old key, so it is in the draft and does not depend on what this window has seen.
 */
export function followOwnLinks(
  choice: AdSaleClientLink,
  before: readonly LinkedPlacement[],
  after: readonly LinkedPlacement[],
  channelIds: readonly string[],
): AdSaleClientLink {
  const old = Object.entries(choice.own);
  if (!old.length) return choice;
  const of = (channelId: string, items: readonly LinkedPlacement[]) => items.filter((item) => item.channelId === channelId);
  /** The links that wait for a day; a draft may bring them into a window that showed other publications before. */
  const waiting = (channelId: string) => old.filter(([key]) => key.startsWith(placementKey(channelId, "")) && ![...before, ...after].some((item) => item.key === key));
  /** What the channel had: such links, or its last publications. */
  const had = (channelId: string): (readonly [string, string | undefined])[] => {
    const links = waiting(channelId);
    return links.length ? links : of(channelId, before).map(({ key }) => [key, choice.own[key]] as const);
  };
  const common = (links: ReturnType<typeof had>) => links.every(([, link]) => link === links[0][1]) ? links[0]?.[1] : undefined;
  const own: Record<string, string> = {};
  for (const { key, channelId } of after) {
    const link = choice.own[key] ?? (before.some((item) => item.key === key) ? undefined : common(had(channelId)));
    if (link !== undefined) own[key] = link;
  }
  for (const channelId of channelIds) {
    if (of(channelId, after).length) continue;
    const links = had(channelId);
    // Several days taken off at once with different links: it is not known which one the next day gets.
    if (!waiting(channelId).length && common(links) === undefined) continue;
    for (const [key, link] of links) if (link !== undefined) own[key] = link;
  }
  return old.length === Object.keys(own).length && old.every(([key, link]) => own[key] === link) ? choice : { ...choice, own };
}

/** What was really chosen: "no link" is the same as not having looked at the links at all. */
export const chosenLink = (choice: AdSaleClientLink | null | undefined) =>
  choice && (choice.manualFor !== undefined || choice.linkId || choice.channelId || Object.keys(choice.own).length) ? choice : null;

/**
 * The link a deal takes when nobody chose one: the channel's only link, else its active one (a planned publication
 * first, then the latest used). Without a channel only a client's only link counts.
 */
export function defaultClientLink(links: readonly TelegramAdvertiserLink[], channelId?: string | null) {
  const pool = channelId ? links.filter((link) => link.channelId === channelId) : links;
  if (pool.length <= 1) return pool[0];
  return pool.find((link) => link.plannedAt) ?? [...pool].sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""))[0];
}

/** How many of the current publications have a link of their own. */
export function ownLinkCount(choice: AdSaleClientLink, placementKeys: string[]) {
  return placementKeys.filter((key) => ownLink(choice, key, placementKeys.length) !== undefined).length;
}

/** Who buys, and the link they gave. `mixed`: the publications that share the post have different links. */
export type CreativeClient = { advertiserId: string | null; linkId?: string; url?: string; mixed?: boolean };

/** The client of the publications that share one post. */
export function creativeClient(
  choice: AdSaleClientLink | null | undefined,
  advertiserId: string | null,
  postKeys: string[],
  placements: number,
  contact?: string,
): CreativeClient {
  if (!advertiserId && choice?.manualFor !== undefined && choice.manualFor === contact) {
    const urls = new Set(postKeys.map(key => choice.urls?.[key] ?? choice.urls?.[""]));
    return { advertiserId, url: urls.size === 1 ? [...urls][0] : undefined, mixed: urls.size > 1 };
  }
  const ids = new Set(postKeys.map((key) => placementLinkId(choice, advertiserId, key, placements)));
  const [linkId] = ids;
  return ids.size === 1 ? { advertiserId, linkId, url: linkId ? choice?.urls?.[linkId] : undefined, mixed: false } : { advertiserId, mixed: ids.size > 1 };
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
    if (!post?.promoId && !post?.creativeLink) continue;
    const client = creativeClient(sale.clientLink, sale.selectedAdvertiserId, sale.postMode === "individual" ? [key] : keys, keys.length);
    if (client.mixed) return "newSale.creativeMixedLinks" as const;
    if (post.creativeFor !== creativeKey(client) || (client.linkId && !post.creativeLink)) return "newSale.creativeStale" as const;
    if (post.creativeLink && !postLeadsTo(post, post.creativeLink))
      return "newSale.creativeLinkAbsent" as const;
  }
  return null;
}
