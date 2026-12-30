/** A question about the placements or the money, as in the sale window. */
export type DealPart = "where" | "when" | "price" | "post";
/** What the deal window shows besides the shared post, which the deal modal itself opens. */
export type DealView = "card" | "edit" | "who" | DealPart | "bot-post" | "for-all" | "payment-new" | `payment:${string}`;
