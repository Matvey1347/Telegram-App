import { renderAdSaleInviteLink } from "../../ad-sale-invite-template";
import type { SalePlacementDraft } from "../../ad-sale-types";

/** The written post of a placement with its link put in. */
export function heldPost(item: SalePlacementDraft) {
  const post = item.telegramPostId ? null : item.managedPostDraft ?? item.writtenPost?.draft ?? null, link = item.inviteLinkUrl?.trim();
  return post && link ? renderAdSaleInviteLink(post, link) : post;
}

/**
 * Every post the sale holds, back in its own placement. Older drafts kept the written post aside while a published
 * one was being chosen; a published post that was attached stays attached. The link goes into its post and is then
 * forgotten: it belongs to that client and must not fill the place for a link in the next post.
 */
export function restorePosts(placements: SalePlacementDraft[]) {
  const posts = placements.map(heldPost);
  const separate = placements.some(item => item.telegramPostId || item.writtenPost?.separate) ||
    new Set(posts.map(post => JSON.stringify(post))).size > 1;
  return { separate, placements: placements.map((item, index) => ({ ...item, managedPostDraft: posts[index],
    inviteLinkUrl: item.telegramPostId ? item.inviteLinkUrl : "", writtenPost: item.telegramPostId ? item.writtenPost : undefined })) };
}
