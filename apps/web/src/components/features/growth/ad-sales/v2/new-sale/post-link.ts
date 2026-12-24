import { PROMO_INVITE_LINK_TOKEN } from "../../../ad-campaigns/promo-invite-template";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";

/**
 * Whole addresses only: "t.me/…" inside another address or word is not a link of its own.
 * In the text of a forwarded post every special sign has a backslash: "https\://t.me/\+abc".
 */
const ADDRESS = /(?<![\p{L}\p{N}])https?\\?:\/\/(?:\\[_#+~:]|[^\s<>()[\]"'`*|\\])+|(?<![\p{L}\p{N}_.@:/=-])(?:t|telegram)\.me\/(?:\\[_#+~:]|[^\s<>()[\]"'`*|\\])+/giu;
const TELEGRAM = /^(?:https?:\/\/)?(?:t|telegram)\.me\/./i;
const ONE_LINK = /^(?:https?:\/\/)?(?:t|telegram)\.me\/[\w+/?=&-]*[\w/-]$/i;
/** The punctuation that follows an address in a sentence. */
const SENTENCE_END = /[^\p{L}\p{N}_/-]+$/u;
/** The address of a named link, "[Join](…" or href="…": it is written in full, like the address of a button. */
const NAMED = /(?:\]\(|=")$/;

export const isPostLink = (value: string) => ONE_LINK.test(value);

const escaped = (value: string) => value.replace(/[\\`*_[\]()#+~|>:]/g, "\\$&");
const unescaped = (value: string) => value.replace(/\\([\s\S])/g, "$1");
const bare = (address: string) => address.replace(/&amp;/g, "&").replace(/^https?:\/\//i, "").replace(/^[^/]+/, host => host.toLowerCase());
export const sameLink = (one: string, other: string) => bare(one) === bare(other);

/** Changes every address of a text. In our markup "__" after an address is cut off only where it closes an open italic. */
function mapAddresses(value: string, markup: boolean, change: (address: string) => string) {
  let end = 0, italic = false;
  return value.replace(ADDRESS, (match, offset: number) => {
    const between = value.slice(end, offset);
    if (markup && unescapedPairs(between) % 2) italic = !italic;
    let own = match;
    if (!NAMED.test(between)) {
      own = own.replace(SENTENCE_END, "");
      if (italic && /(?<!\\)__$/.test(own)) own = own.slice(0, -2).replace(SENTENCE_END, "");
    }
    end = offset + own.length;
    return change(own) + match.slice(own.length);
  });
}
const unescapedPairs = (text: string) => text.replace(/\\[\s\S]/g, "").split("__").length - 1;

/** The different Telegram links of the post. A place left for a link is always the client's, so then it is the only one. */
export function postLinks(post: PlacementManagedPostDraft) {
  const links: string[] = [];
  const add = (address: string) => {
    if (TELEGRAM.test(address)) links.push(address.replace(/&amp;/g, "&").replace(/^(?!https?:)/i, "https://"));
    return address;
  };
  const urls = post.buttonRows.flat().map(button => button.url.trim());
  if ([unescaped(post.text), post.plainText, post.formattedHtml, ...urls].some(value => value?.includes(PROMO_INVITE_LINK_TOKEN))) return [PROMO_INVITE_LINK_TOKEN];
  mapAddresses(post.text, true, address => { add(unescaped(address)); return address; });
  for (const value of [post.plainText, post.formattedHtml]) mapAddresses(value ?? "", false, add);
  urls.forEach(add);
  return links.filter((link, index) => links.findIndex(other => sameLink(other, link)) === index);
}

/** The same post with `link` replaced by `next`; every other address in it stays as it was. */
export function withPostLink<T extends PlacementManagedPostDraft>(post: T, link: string, next: string): T {
  const token = link === PROMO_INVITE_LINK_TOKEN;
  const put = (value: string, replacement = next) => token ? value.split(link).join(replacement)
    : mapAddresses(value, false, address => sameLink(address, link) ? replacement : address);
  const text = token ? put(post.text).split(escaped(link)).join(escaped(next))
    : mapAddresses(post.text, true, address => !sameLink(unescaped(address), link) ? address : address.includes("\\") ? escaped(next) : next);
  return { ...post, text, plainText: post.plainText && put(post.plainText),
    formattedHtml: post.formattedHtml && put(post.formattedHtml, next.replace(/&/g, "&amp;")),
    buttonRows: post.buttonRows.map(row => row.map(button => ({ ...button, url: token ? put(button.url) : sameLink(button.url.trim(), link) ? next : button.url }))) };
}
