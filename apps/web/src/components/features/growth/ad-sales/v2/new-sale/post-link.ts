import { PROMO_INVITE_LINK_TOKEN } from "../../../ad-campaigns/promo-invite-template";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";

/** Whole addresses only: "t.me/…" inside another address or word is not a link of its own. */
const ADDRESS = /(?<![\p{L}\p{N}])https?:\/\/[^\s<>()[\]"'`*|]+|(?<![\p{L}\p{N}_.@:/=-])(?:t|telegram)\.me\/[^\s<>()[\]"'`*|]+/giu;
const TELEGRAM = /^(?:https?:\/\/)?(?:t|telegram)\.me\/./i;
const ONE_LINK = /^(?:https?:\/\/)?(?:t|telegram)\.me\/[\w+/?=&-]*[\w/-]$/i;

export const isPostLink = (value: string) => ONE_LINK.test(value);

/** Without the punctuation, or the "__" of italic text, that follows it in a sentence. */
const trimmed = (address: string) => address.replace(/(?:__|[^\p{L}\p{N}_/-])+$/u, "");
const bare = (address: string) => address.replace(/&amp;/g, "&").replace(/^https?:\/\//i, "").replace(/^[^/]+/, host => host.toLowerCase());
export const sameLink = (one: string, other: string) => bare(one) === bare(other);

const everyText = (post: PlacementManagedPostDraft) =>
  [post.text, post.plainText ?? "", post.formattedHtml ?? "", ...post.buttonRows.flat().map(button => button.url)].join("\n");

/** The different Telegram links of the post. A place left for a link is always the client's, so then it is the only one. */
export function postLinks(post: PlacementManagedPostDraft) {
  const all = everyText(post);
  if (all.includes(PROMO_INVITE_LINK_TOKEN)) return [PROMO_INVITE_LINK_TOKEN];
  const links = (all.match(ADDRESS) ?? []).map(trimmed).filter(link => TELEGRAM.test(link))
    .map(link => link.replace(/&amp;/g, "&").replace(/^(?!https?:)/i, "https://"));
  return links.filter((link, index) => links.findIndex(other => sameLink(other, link)) === index);
}

/** The same post with `link` replaced by `next`; every other address in it stays as it was. */
export function withPostLink<T extends PlacementManagedPostDraft>(post: T, link: string, next: string): T {
  const put = (value: string, replacement = next) => link === PROMO_INVITE_LINK_TOKEN ? value.split(link).join(replacement)
    : value.replace(ADDRESS, address => {
      const own = trimmed(address);
      return sameLink(own, link) ? replacement + address.slice(own.length) : address;
    });
  return { ...post, text: put(post.text), plainText: post.plainText && put(post.plainText),
    formattedHtml: post.formattedHtml && put(post.formattedHtml, next.replace(/&/g, "&amp;")),
    buttonRows: post.buttonRows.map(row => row.map(button => ({ ...button, url: put(button.url) }))) };
}
