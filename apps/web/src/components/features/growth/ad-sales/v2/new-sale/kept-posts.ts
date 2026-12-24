import { renderAdSaleInviteLink } from "../../ad-sale-invite-template";
import type { SalePlacementDraft } from "../../ad-sale-types";

function heldPost(item: SalePlacementDraft) {
  const post = item.telegramPostId ? null : item.managedPostDraft ?? item.writtenPost?.draft ?? null, link = item.inviteLinkUrl?.trim();
  return post && link ? renderAdSaleInviteLink(post, link) : post;
}

/**
 * Every post the sale holds, back in its own placement. Older drafts kept the written post aside while a published
 * one was being chosen; a published post that was attached stays attached.
 */
export function restorePosts(placements: SalePlacementDraft[]) {
  const posts = placements.map(heldPost);
  const separate = placements.some(item => item.telegramPostId || item.writtenPost?.separate) ||
    new Set(posts.map(post => JSON.stringify(post))).size > 1;
  return { separate, placements: placements.map((item, index) => ({ ...item, managedPostDraft: posts[index],
    writtenPost: item.telegramPostId ? item.writtenPost : undefined })) };
}
