import { hasPost, titledPost, withPost, withSource, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { creativeKey, type CreativeClient } from "../../ad-sale-client-link";
import { linkAddress, withAllPostLinks } from "./post-link";
import { renderAdSaleInviteLink } from "../../ad-sale-invite-template";
import type { SalePlacementDraft } from "../../ad-sale-types";

/** The row that stands for every placement of the sale. */
export const ALL_PLACEMENTS = "all";

/** Nothing is chosen yet: the bot is where the posts of a sale usually come from. */
export function postValue(item: SalePlacementDraft): PostValue {
  const { postSource: source = "bot", managedPostDraft: draft = null } = item;
  // The classic window adds a post without knowing about the choice.
  return { source: draft && (source === "later" || source === "none") ? "bot" : source, draft, creativeId: item.postCreativeId, kept: item.keptPosts };
}

/** A replacement post, including an asynchronous bot import, inherits the chosen destination. */
export function linkedPost(value: PostValue, client: CreativeClient): PostValue {
  if (!value.draft || !client.url || client.mixed) return value;
  const url = linkAddress(client.url);
  const draft = withAllPostLinks(value.draft, url);
  return { ...value, draft: titledPost({ ...draft, creativeLink: url, creativeFor: creativeKey(client) }) };
}

export const withPostValue = (item: SalePlacementDraft, value: PostValue): SalePlacementDraft => ({ ...item, managedPostDraft: value.draft,
  postSource: value.source, postCreativeId: value.creativeId, keptPosts: value.kept, telegramPostId: null, inviteLinkUrl: "", writtenPost: undefined });

/** The post all the placements have together: the first one written among them. */
export const sharedPost = (placements: SalePlacementDraft[]) => {
  const values = placements.map(postValue);
  return values.find(value => hasPost(value.draft)) ?? values[0];
};

/** The written post of a placement with its link put in. */
export function heldPost(item: SalePlacementDraft) {
  const post = item.telegramPostId ? null : item.managedPostDraft ?? item.writtenPost?.draft ?? null, link = item.inviteLinkUrl?.trim();
  return post && link ? renderAdSaleInviteLink(post, link) : post;
}

/** The published post is taken off; the one written before it, if any, comes back. */
export const withoutPublished = (item: SalePlacementDraft) => {
  const held = heldPost({ ...item, telegramPostId: null });
  return withPostValue(item, held ? withPost(postValue(item), held) : postValue(item));
};

/**
 * Every post the sale holds, back in its own placement. Older drafts kept the written post aside while a published
 * one was being chosen; a published post that was attached stays attached. `none`: the whole sale was left without a
 * post, its posts are only kept.
 */
export function restorePosts(placements: SalePlacementDraft[], none = false) {
  const posts = placements.map(item => {
    const post = heldPost(item);
    return post?.creativeLink ? titledPost(withAllPostLinks(post, post.creativeLink)) : post;
  });
  const separate = placements.some(item => item.telegramPostId || item.writtenPost?.separate) ||
    new Set(placements.map((item, index) => JSON.stringify([posts[index], item.postSource, item.postCreativeId]))).size > 1;
  return { separate, placements: placements.map((item, index): SalePlacementDraft => {
    const restored = { ...item, managedPostDraft: posts[index], inviteLinkUrl: item.telegramPostId ? item.inviteLinkUrl : "",
      writtenPost: item.telegramPostId ? item.writtenPost : undefined };
    return none ? withPostValue(restored, withSource(postValue(withoutPublished(restored)), "none")) : restored;
  }) };
}
