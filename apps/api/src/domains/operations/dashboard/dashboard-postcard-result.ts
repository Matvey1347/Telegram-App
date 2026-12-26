export type PostcardPromotion = {
  published: boolean;
  links: Array<{ id: string; pending: number | null; beforeStart: number | null }>;
};

/** Count observed link counters once; an unpublished or unobserved VP is missing. */
export function calculatePostcardResult({ promotions }: { promotions: PostcardPromotion[] }) {
  const links = new Map<string, { pending: number | null; beforeStart: number | null }>();
  let missingPromotions = 0;
  for (const promotion of promotions) {
    if (!promotion.published || !promotion.links.length || promotion.links.some((link) => link.pending == null)) missingPromotions++;
    if (!promotion.published) continue;
    for (const link of promotion.links) {
      links.set(link.id, { pending: link.pending, beforeStart: link.beforeStart });
    }
  }
  const values = [...links.values()];
  const waiting = values.filter((link) => link.pending != null);
  return {
    waiting: waiting.length ? waiting.reduce((sum, link) => sum + (link.pending ?? 0), 0) : null,
    beforeStart: values.length && values.every((link) => link.beforeStart != null) ? values.reduce((sum, link) => sum + (link.beforeStart ?? 0), 0) : null,
    missingPromotions,
  };
}
