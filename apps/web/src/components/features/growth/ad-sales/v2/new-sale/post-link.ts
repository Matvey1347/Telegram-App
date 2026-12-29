import { parse as parseDomain } from "tldts";
import { replaceAllLinksInPost } from "@telegram-system/shared";
import { PROMO_INVITE_LINK_TOKEN } from "../../../ad-campaigns/promo-invite-template";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";

/**
 * Whole addresses only: "t.me/…" inside another address or word is not a link of its own.
 * In the text of a forwarded post every special sign has a backslash: "https\://t.me/\+abc".
 */
const SCHEME = /(?<![\p{L}\p{N}])(?:https?\\?:\/\/|tg:\/\/(?:join|resolve|user)\b)/u;
const DOMAIN = /(?<![\p{L}\p{N}_.@:/=-])(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}(?![\p{L}\p{N}])/u;
// A URL may contain balanced parentheses inside a Markdown link target.
const TAIL = /(?:\\[_#+~:]|\((?:[^\s<>()]|\([^\s<>()]*\))*\)|[^\s<>()[\]"'`*|\\])*/;
const ADDRESS = new RegExp(`(?:${SCHEME.source}|(${DOMAIN.source}))${TAIL.source}`, "giu");
const TELEGRAM = /^(?:https?:\/\/)?(?:t|telegram)\.me\/./i;
const ONE_LINK = /^(?:https?:\/\/)?(?:t|telegram)\.me\/[\w+/?=&-]*[\w/=-]$/i;
/** The punctuation that follows an address in a sentence. The signs an address itself may end with, like "=", stay in it. */
const SENTENCE_END = /(?:&(?:quot|lt|gt);|(?<!&amp);|[^\p{L}\p{N}_/=&#%+~$@;-])+$/u;
/** Our markup that may close right after an address: italic, underlined, struck out. */
const MARKERS = ["__", "++", "~~"];
/** The address of a named link, "[Join](…" or href="…": it is written in full, like the address of a button. */
const NAMED = /(?:\]\(|=")$/;

export const isPostLink = (value: string) => ONE_LINK.test(value);

const escaped = (value: string) => value.replace(/[\\`*_[\]()#+~|>:]/g, "\\$&");
const unescaped = (value: string) => value.replace(/\\([\s\S])/g, "$1");
const bare = (address: string) => address.replace(/&amp;/g, "&").replace(/^https?:\/\//i, "").replace(/^[^/]+/, host => host.toLowerCase());
export const sameLink = (one: string, other: string) => bare(one) === bare(other);

/** Changes every address of a text. In our markup "__", "++" or "~~" after an address is cut off only where it closes an open one. */
function mapAddresses(value: string, markup: boolean, change: (address: string) => string) {
  const open = new Set<string>();
  let end = 0;
  return value.replace(ADDRESS, (match, domain: string | undefined, offset: number) => {
    // Plain copy may contain email, filenames, product names or a missed space after a period.
    if (domain) {
      const suffix = domain.slice(domain.lastIndexOf(".") + 1);
      const tail = match.slice(domain.length);
      if (tail.split("/")[0].includes("@") ||
        (!tail.startsWith("/") && (suffix !== suffix.toLowerCase() || !parseDomain(domain).isIcann))) return match;
    }
    const between = value.slice(end, offset);
    const plain = between.replace(/\\[\s\S]/g, "");
    if (markup) for (const marker of MARKERS) if (plain.split(marker).length % 2 === 0 && !open.delete(marker)) open.add(marker);
    let own = match;
    if (!NAMED.test(between)) {
      own = own.replace(SENTENCE_END, "");
      const closing = new Set(open);
      for (let marker; (marker = [...closing].find(item => own.endsWith(item) && !own.endsWith(`\\${item}`)));) {
        closing.delete(marker);
        own = own.slice(0, -2).replace(SENTENCE_END, "");
      }
    }
    end = offset + own.length;
    return change(own) + match.slice(own.length);
  });
}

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

export const linkAddress = (url: string) => url.startsWith("@") ? `https://t.me/${url.slice(1)}` : /^https?:\/\//i.test(url) ? url : `https://${url}`;

/** Bot imports escape the scheme and the placeholder in managed markup. */
export function withAllPostLinks<T extends PlacementManagedPostDraft>(draft: T, url: string): T {
  const mask = (value: string, markup = false) => mapAddresses(value, markup, () => PROMO_INVITE_LINK_TOKEN);
  const text = mask(draft.text, true).replaceAll(escaped(PROMO_INVITE_LINK_TOKEN), PROMO_INVITE_LINK_TOKEN);
  const { post } = replaceAllLinksInPost({
    ...draft, text, buttonRows: [],
    plainText: draft.plainText && mask(draft.plainText),
    formattedHtml: draft.formattedHtml && mask(draft.formattedHtml),
  }, url);
  return { ...post, buttonRows: draft.buttonRows.map(row => row.map(button => ({ ...button, url }))) };
}

/** Every different web address of the post, not only the Telegram ones. */
export function postAddresses(post: PlacementManagedPostDraft) {
  const found: string[] = [];
  const add = (address: string) => { found.push(address.replace(/&amp;/g, "&").replace(/^(?!https?:)/i, "https://")); return address; };
  mapAddresses(post.text, true, address => { add(unescaped(address)); return address; });
  mapAddresses(post.formattedHtml ?? "", false, add);
  post.buttonRows.flat().forEach(button => { if (button.url.trim()) add(button.url.trim()); });
  return found.filter((address, index) => found.findIndex(other => sameLink(other, address)) === index);
}

/** A literal fallback must not match part of a longer word or address. */
function containsWholeAddress(value: string | undefined, url: string) {
  if (!value || !url) return false;
  for (let from = 0, index = value.indexOf(url); index !== -1; index = value.indexOf(url, from)) {
    from = index + 1;
    let start = index;
    let end = index + url.length;
    const marker = ["**", "__", "++", "~~", "`"].find(item =>
      value.slice(start - item.length, start) === item && value.startsWith(item, end));
    if (marker) { start -= marker.length; end += marker.length; }
    const before = value[start - 1];
    const after = value.slice(end);
    if ((!before || /[\s([{"'<>]/u.test(before)) &&
      /^(?:$|[\s<>"'`]|[.,!?;:)\]}]+(?=$|[\s<>"'`]))/u.test(after)) return true;
  }
  return false;
}

/** Whether the post leads to this address, whatever site it is on. */
export function postLeadsTo(post: PlacementManagedPostDraft, url: string) {
  if (postAddresses(post).some(address => sameLink(address, url))) return true;
  // An address with signs that end one in a sentence, like brackets, is never read whole, so it is looked for as it is.
  let whole = false;
  mapAddresses(url, false, address => { whole ||= address === url; return address; });
  return !whole && [unescaped(post.text), post.formattedHtml?.replace(/&amp;/g, "&")].some(value => containsWholeAddress(value, url));
}

/** The new address the post still waits for, while the link it was asked for is in the post. */
export function openPostLink({ openLink, ...post }: PlacementManagedPostDraft) {
  const links = postLinks(post);
  return openLink && (links.some(link => sameLink(link, openLink.link)) ||
    (!openLink.link && openLink.typed !== undefined)) ? openLink : undefined;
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
