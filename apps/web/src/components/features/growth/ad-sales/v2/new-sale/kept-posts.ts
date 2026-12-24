import type { SalePlacementDraft } from "../../ad-sale-types";

type WrittenPost = NonNullable<SalePlacementDraft["writtenPost"]>;

const differ = (placements: SalePlacementDraft[]) =>
  new Set(placements.map(item => JSON.stringify(item.managedPostDraft ?? null))).size > 1;
const written = (item: SalePlacementDraft, separate: boolean): WrittenPost | undefined =>
  item.managedPostDraft ? { draft: item.managedPostDraft, separate } : undefined;

/**
 * Keeps the written post of every placement in the placement itself, so it survives other questions and a saved draft.
 * `separate` is known only when the posts were on the screen; `clear` takes them out of the sale.
 */
export function putPostsAside(placements: SalePlacementDraft[], separate: boolean | undefined, clear: boolean) {
  const each = separate ?? differ(placements);
  return placements.map(item => ({
    ...item,
    writtenPost: separate === undefined ? item.writtenPost ?? written(item, each) : written(item, each),
    ...(clear ? { managedPostDraft: null } : {}),
  }));
}

/** Returns the written posts to the sale: each to its own placement, or the shared one to all of them. */
export function bringPostsBack(placements: SalePlacementDraft[]) {
  const posts = placements.map(item => item.writtenPost ?? written(item, differ(placements)));
  const separate = posts.some(post => post?.separate), shared = posts.find(Boolean)?.draft ?? null;
  return { separate, placements: placements.map((item, index) => ({ ...item, telegramPostId: null, writtenPost: undefined,
    managedPostDraft: separate ? posts[index]?.draft ?? null : shared })) };
}
