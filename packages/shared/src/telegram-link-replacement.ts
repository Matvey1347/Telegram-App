import type { TelegramPostButtonRows } from "./types/telegram-post-buttons";

/**
 * Replaces every link of a Telegram post with one new link. The module is pure
 * (no browser, no backend runtime) so the website editor and the Telegram bot
 * share the exact same behaviour.
 *
 * What counts as a link: `http(s)://` URLs, `t.me/…` and `telegram.me/…`
 * (with or without a scheme), `tg://resolve` and `tg://join` deep links, and
 * the legacy `{{invite_link}}` placeholder. `tg://emoji`, `tg://time`,
 * `tg-post:` and `mailto:` are formatting/internal references and stay as is.
 * The same pattern is applied to the markdown text, the plain text, the HTML
 * (`href` and visible text) and every button URL, so a markdown link target,
 * an `<a href>` and a bare URL are all replaced while the visible label of a
 * `[label](url)` link is kept.
 */

export type LinkReplaceablePost = {
  text: string;
  plainText?: string | null;
  formattedHtml?: string | null;
  buttonRows: TelegramPostButtonRows;
};

const URL_CHAR = String.raw`[^\s<>()"'[\]{}]`;
const URL_END = String.raw`[^\s<>()"'[\]{}.,!?;:*_~|\x60]`;
// A URL may contain balanced parentheses, nested up to two levels deep.
function urlParentheses(character: string) {
  const inner = String.raw`\(${character}*\)`;
  return String.raw`\((?:${character}|${inner})*\)`;
}
const URL_GROUP = urlParentheses(URL_CHAR);
const LINK_PATTERN = new RegExp(
  String.raw`\{\{invite_link\}\}|(?:https?:\/\/|tg:\/\/(?:resolve|join)\b|(?<![\w@./-])(?:t\.me|telegram\.me)\/)(?:${URL_CHAR}|${URL_GROUP})*(?:${URL_END}|${URL_GROUP})`,
  "gi",
);

const MARKDOWN_URL_CHAR = String.raw`[^\s<>()]`;
const MARKDOWN_HTTP_LINK_PATTERN = new RegExp(
  String.raw`\[([^\]\n]+)\]\((https?:\/\/(?:${MARKDOWN_URL_CHAR}|${urlParentheses(MARKDOWN_URL_CHAR)})+)\)`,
  "gi",
);

export function replaceTelegramMarkdownHttpLinks(
  text: string,
  replace: (label: string, url: string) => string,
): string {
  return text.replace(MARKDOWN_HTTP_LINK_PATTERN, (_match, label: string, url: string) =>
    replace(label, url),
  );
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Normalizes what a person typed into a link usable in a post: trims it,
 * adds `https://` to a bare `t.me/…` or `domain.tld/…`, and encodes the
 * characters that would break markdown links. Returns `null` when the input is
 * not an http(s) link.
 */
export function normalizeReplacementLink(input: string): string | null {
  const value = input.trim();
  if (!value || /\s/.test(value)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
    ? value
    : `https://${value}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".")) return null;
  } catch {
    return null;
  }
  return withScheme.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function replaceInString(
  value: string,
  link: string,
  encode: (link: string) => string,
) {
  let count = 0;
  const replacement = encode(link);
  const result = value.replace(LINK_PATTERN, () => {
    count += 1;
    return replacement;
  });
  return { value: result, count };
}

export function countLinksInText(value: string | null | undefined) {
  return value ? (value.match(LINK_PATTERN)?.length ?? 0) : 0;
}

/** Distinct links of a post in order of appearance (text, then buttons). */
export function listPostLinks(post: LinkReplaceablePost): string[] {
  const found = new Set<string>();
  const source = post.text || post.plainText || post.formattedHtml || "";
  for (const match of source.matchAll(LINK_PATTERN)) found.add(match[0]);
  for (const row of post.buttonRows)
    for (const button of row)
      for (const match of button.url.matchAll(LINK_PATTERN))
        found.add(match[0]);
  return [...found];
}

export function replaceAllLinksInPost<T extends LinkReplaceablePost>(
  post: T,
  newLink: string,
): { post: T; replacedCount: number } {
  const identity = (link: string) => link;
  const text = replaceInString(post.text, newLink, identity);
  const plain =
    post.plainText == null
      ? null
      : replaceInString(post.plainText, newLink, identity);
  const html =
    post.formattedHtml == null
      ? null
      : replaceInString(post.formattedHtml, newLink, escapeHtml);
  let buttonCount = 0;
  const buttonRows = post.buttonRows.map((row) =>
    row.map((button) => {
      const replaced = replaceInString(button.url, newLink, identity);
      buttonCount += replaced.count;
      return replaced.count ? { ...button, url: replaced.value } : button;
    }),
  );
  // text, plain text and HTML repeat the same links: count them once, but
  // still notice a link that only lives in an HTML `href`.
  const hrefCount = (post.formattedHtml ?? "")
    .split(/href\s*=\s*(["'])/i)
    .reduce(
      (total, part, index, parts) =>
        index > 0 && index % 2 === 0
          ? total + countLinksInText(part.split(parts[index - 1])[0])
          : total,
      0,
    );
  const textCount = Math.max(text.count, plain?.count ?? 0, hrefCount);
  return {
    post: {
      ...post,
      text: text.value,
      plainText: plain ? plain.value : post.plainText,
      formattedHtml: html ? html.value : post.formattedHtml,
      buttonRows,
    },
    replacedCount: textCount + buttonCount,
  };
}
