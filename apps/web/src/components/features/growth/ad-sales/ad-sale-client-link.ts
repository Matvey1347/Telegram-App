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
