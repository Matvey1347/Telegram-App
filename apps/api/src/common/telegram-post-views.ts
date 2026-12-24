/** A post's views as the owner counts a placement: the first 72 hours, never more. */
export type PostViewsSource = {
  viewsCount: number | null;
  performance?: { views72h: number | null } | null;
};

export const POST_VIEWS_SELECT = {
  viewsCount: true,
  performance: { select: { views72h: true } },
} as const;

/**
 * Views of one placement after 72 hours. Older posts keep their recorded
 * 72-hour value; younger ones, or posts without a snapshot, show the latest
 * known views. Nothing is invented: null stays null.
 */
export function placementViews(post: PostViewsSource): number | null {
  const at72h = post.performance?.views72h;
  return at72h != null ? at72h : post.viewsCount;
}
