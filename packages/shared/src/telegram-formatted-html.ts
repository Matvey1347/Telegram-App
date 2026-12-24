/** Contract for the stored `formattedHtml` field: API validation and web preview. */
export const TELEGRAM_FORMATTED_HTML_MAX_LENGTH = 48_000;

export const TELEGRAM_FORMATTED_HTML_ATTRIBUTES: Readonly<
  Record<string, readonly string[]>
> = {
  a: ["href"],
  b: [],
  strong: [],
  i: [],
  em: [],
  u: [],
  s: [],
  strike: [],
  del: [],
  ins: [],
  br: [],
  code: ["class"],
  pre: ["language", "lang"],
  blockquote: ["expandable"],
  span: ["class"],
  "tg-spoiler": [],
  "tg-emoji": ["emoji-id"],
  "tg-time": ["unix", "format"],
};

const INVITE_LINK_PLACEHOLDER = "{{invite_link}}";
const TAG_RE =
  /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?)*)\s*\/?>/y;
const ATTR_RE =
  /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g;

const fromCode = (code: number) =>
  code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";

/** Only http, https and tg links, judged after entity decoding. */
export function isSafeTelegramHref(raw: string): boolean {
  const decoded = raw
    .replace(/&#x([0-9a-f]+);?/gi, (_m, h: string) => fromCode(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_m, d: string) => fromCode(parseInt(d, 10)))
    .replace(/&(?:colon|Tab|NewLine);/gi, "")
    .replace(/[\u0000-\u0020\u007f-\u009f]/g, "");
  return /^(?:https?|tg):/i.test(decoded);
}

function isAllowedValue(tag: string, name: string, value: string) {
  if (name === "href")
    return value === INVITE_LINK_PLACEHOLDER || isSafeTelegramHref(value);
  if (name !== "class") return true;
  const classes = value.split(/\s+/).filter(Boolean);
  const pattern = tag === "span" ? /^(?:tg-)?spoiler$/ : /^language-[\w+#.-]+$/;
  return classes.length > 0 && classes.every((item) => pattern.test(item));
}

/** Returns why the HTML is not acceptable, or null. Never rewrites it. */
export function findTelegramHtmlViolation(html: string): string | null {
  if (html.length > TELEGRAM_FORMATTED_HTML_MAX_LENGTH)
    return `is longer than ${TELEGRAM_FORMATTED_HTML_MAX_LENGTH} characters`;
  // Every "<" a browser would treat as markup must be a complete allowed tag.
  for (const start of html.matchAll(/<(?=[a-zA-Z\/!?])/g)) {
    TAG_RE.lastIndex = start.index;
    const match = TAG_RE.exec(html);
    if (!match) return "contains malformed markup";
    const [, closing, rawName, rawAttributes] = match;
    const tag = rawName.toLowerCase();
    if (
      !Object.prototype.hasOwnProperty.call(
        TELEGRAM_FORMATTED_HTML_ATTRIBUTES,
        tag,
      )
    )
      return `contains a forbidden tag <${tag.slice(0, 20)}>`;
    for (const attribute of rawAttributes.matchAll(ATTR_RE)) {
      const name = attribute[1].toLowerCase();
      const value = attribute[2] ?? attribute[3] ?? attribute[4] ?? "";
      if (
        closing ||
        !TELEGRAM_FORMATTED_HTML_ATTRIBUTES[tag].includes(name) ||
        !isAllowedValue(tag, name, value)
      )
        return `contains a forbidden attribute on <${tag}>`;
    }
  }
  return null;
}
