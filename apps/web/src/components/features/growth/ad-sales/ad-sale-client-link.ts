/** The client's link a leads deal advertises, chosen for one client. */
export type AdSaleClientLink = {
  advertiserId: string;
  linkId: string;
  /** The client's channel of `linkId`, for the review. */
  label: string;
  /** Placements with a link of their own by placement key; "" is no link. */
  own: Record<string, string>;
};

/** The link a placement is sent with; a choice made for another client never counts. */
export function placementLinkId(
  choice: AdSaleClientLink | null | undefined,
  advertiserId: string | null,
  placementKey: string,
) {
  if (!choice || choice.advertiserId !== advertiserId) return undefined;
  return (choice.own[placementKey] ?? choice.linkId) || undefined;
}
