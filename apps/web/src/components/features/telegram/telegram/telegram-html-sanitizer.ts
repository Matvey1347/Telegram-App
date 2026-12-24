import {
  isSafeTelegramHref,
  TELEGRAM_FORMATTED_HTML_ATTRIBUTES,
} from "@telegram-system/shared";

/**
 * Allowlist sanitizer for Telegram-formatted HTML (stored XSS guard).
 * String tokenizer, so it behaves the same on server and client.
 */
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "template", "noscript"]);
const SPAN_CLASSES = new Set(["tg-spoiler", "spoiler"]);
const TAG_RE =
  /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?)*)\s*\/?>/g;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g;

const escapeAttr = (value: string) =>
  value.replace(/&(?!(?:\w+|#\d+|#x[0-9a-f]+);)/gi, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function safeValue(name: string, tag: string, raw: string): string | null {
  if (name === "href") {
    return isSafeTelegramHref(raw) ? raw : null;
  }
  if (name === "class" && tag === "span") {
    return raw.split(/\s+/).every((c) => SPAN_CLASSES.has(c)) && raw.trim() ? raw : null;
  }
  if (name === "class" && tag === "code") {
    const kept = raw.split(/\s+/).filter((c) => /^language-[\w+#.-]+$/.test(c));
    return kept.length ? kept.join(" ") : null;
  }
  return raw;
}

export function sanitizeTelegramHtml(html: string): string {
  let out = "";
  let cursor = 0;
  let skipUntil: string | null = null;
  for (const match of html.matchAll(TAG_RE)) {
    const [full, closing, rawName, rawAttrs] = match;
    const index = match.index ?? 0;
    const name = rawName.toLowerCase();
    const text = html.slice(cursor, index);
    cursor = index + full.length;
    if (skipUntil) {
      if (closing && name === skipUntil) skipUntil = null;
      continue;
    }
    out += text.replace(/</g, "&lt;");
    if (!closing && DROP_WITH_CONTENT.has(name)) {
      skipUntil = name;
      continue;
    }
    if (!Object.hasOwn(TELEGRAM_FORMATTED_HTML_ATTRIBUTES, name)) continue;
    const allowed = TELEGRAM_FORMATTED_HTML_ATTRIBUTES[name];
    if (closing) {
      out += `</${name}>`;
      continue;
    }
    let attrs = "";
    for (const attr of rawAttrs.matchAll(ATTR_RE)) {
      const attrName = attr[1].toLowerCase();
      if (!allowed.includes(attrName)) continue;
      const raw = attr[2] ?? attr[3] ?? attr[4] ?? "";
      const value = safeValue(attrName, name, raw);
      if (value === null) continue;
      attrs += attrName === "expandable" && !raw ? " expandable" : ` ${attrName}="${escapeAttr(value)}"`;
    }
    out += `<${name}${attrs}>`;
  }
  if (!skipUntil) out += html.slice(cursor).replace(/</g, "&lt;");
  return out;
}
