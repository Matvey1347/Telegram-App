const MAX_OPERATIONAL_ERROR_LENGTH = 500;

const REDACTIONS: Array<[RegExp, string]> = [
  [/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_BOT_TOKEN]'],
  [
    /https:\/\/api\.telegram\.org\/bot[^/\s]+/gi,
    'https://api.telegram.org/bot[REDACTED]',
  ],
  [/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]'],
  [
    /["'](secret|token|password|apiKey|api_key)["']\s*:\s*["'][^"']*["']/gi,
    '"$1":"[REDACTED]"',
  ],
  [/(secret|token|password|api[-_ ]?key)\s*[=:]\s*[^\s,;]+/gi, '$1=[REDACTED]'],
];

export function sanitizeOperationalError(
  error: unknown,
  fallback = 'Operational request failed',
) {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : fallback;
  let value = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  for (const [pattern, replacement] of REDACTIONS) {
    value = value.replace(pattern, replacement);
  }
  if (!value) value = fallback;
  return value.slice(0, MAX_OPERATIONAL_ERROR_LENGTH);
}

// Provider errors can carry whole pages; the patterns below must not scan them.
const MAX_SCANNED_LENGTH = 2_000;
const REDACTED = '[REDACTED]';

// `"stringSession":`, `\"token\":` - a JSON property, or `password =`, `session:` in plain text.
// Plain names must end with the secret word: `SESSION_REVOKED: ...` is a cause, not a credential.
const CREDENTIAL_NAME =
  /\\*["'](?<property>[\w-]*(?:session|token|secret|password|api[_-]?key|auth[_-]?key|hash)[\w-]*)\\*["']\s*[:=]\s*|(?<![\w-])(?<name>[\w-]*(?:session(?:[_-]?(?:string|key|id))?|token|secret|password|api[_-]?(?:key|hash)|auth[_-]?key|access[_-]?hash))\s*[:=]\s*/gi;

/** Index after the credential value that starts at `start`. */
function credentialEnd(text: string, start: number) {
  const rest = text.slice(start);
  const opening = /^(\\*)(["'])/.exec(rest);
  if (opening) {
    // The closing quote is escaped exactly as deep as the opening one; deeper quotes belong to the value.
    const depth = opening[1].length;
    const quotes = new RegExp(`(\\\\*)${opening[2]}`, 'g');
    quotes.lastIndex = opening[0].length;
    for (let quote = quotes.exec(rest); quote; quote = quotes.exec(rest)) {
      if (quote[1].length % (2 * depth + 2) === depth)
        return start + quotes.lastIndex;
    }
    return text.length;
  }
  // An object or a list may nest anything: drop the rest of the text.
  if (/^[{[]/.test(rest) && !rest.startsWith(REDACTED)) return text.length;
  return start + (/^[^\s,;}]*/.exec(rest)?.[0].length ?? 0);
}

function redactCredentials(text: string) {
  let result = '';
  let position = 0;
  for (const match of text.matchAll(CREDENTIAL_NAME)) {
    const end = credentialEnd(text, match.index + match[0].length);
    if (match.index < position) {
      // Inside a dropped value (`session=password="a b"`): drop up to the farther end.
      position = Math.max(position, end);
      continue;
    }
    const { property, name } = match.groups ?? {};
    result += text.slice(position, match.index);
    result += property ? `"${property}":"${REDACTED}"` : `${name}=${REDACTED}`;
    position = end;
  }
  return result + text.slice(position);
}

const ADDRESSES = [
  // Any scheme, Telegram hosts and invite paths.
  /\S*(?:t\.me|telegram\.(?:me|dog)|:\/\/|\btg:|joinchat\/)\S*/gi,
  // Other hosts written without a scheme: `host/path`, `host:port`, `host?query`.
  /\S*[\p{L}\d-]\.\p{L}{2,}(?::\d|[/?#])\S*/giu,
  // Bare hosts by common zones only: `channels.GetFullChannel` is a method, not an address.
  /\S*[\p{L}\d-]\.(?:com|net|org|io|me|ru|ua|app|dev|link|info|xyz|site|online|pro|co|gg)(?![\p{L}\d_])\S*/giu,
];

/** A failure reason that is stored or sent to people: no credentials, sessions or addresses. */
export function sanitizeStoredFailureReason(
  error: unknown,
  fallback = 'Operational request failed',
) {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : fallback;
  // Before the length limit, so that a cut cannot hide a half-written secret.
  let value = redactCredentials(raw.slice(0, MAX_SCANNED_LENGTH));
  for (const address of ADDRESSES) value = value.replace(address, '[link]');
  return sanitizeOperationalError(value, fallback);
}
