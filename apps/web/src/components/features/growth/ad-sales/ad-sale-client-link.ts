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
