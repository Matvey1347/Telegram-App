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
const QUOTED_VALUE = String.raw`(?:\\*"[^"]*(?:"|$)|\\*'[^']*(?:'|$)|\{[^}]*(?:\}|$)|\[[^\]]*(?:\]|$))`;

const PRIVATE_FAILURE_PARTS: Array<[RegExp, string]> = [
  // A credential as a JSON property; a cut-off value has no closing quote.
  [
    new RegExp(
      String.raw`\\*["']([\w-]*(?:session|token|secret|password|api[_-]?key|auth[_-]?key|hash)[\w-]*)\\*["']\s*:\s*(?:${QUOTED_VALUE}|[^\s,;}]+)`,
      'gi',
    ),
    '"$1":"[REDACTED]"',
  ],
  [
    new RegExp(
      String.raw`\b((?:string[_-]?)?session(?:[_-]?(?:string|key|id))?|api[_-]?hash|auth[_-]?key)\s*[=:]\s*(?:${QUOTED_VALUE}|[^\s,;]+)`,
      'gi',
    ),
    '$1=[REDACTED]',
  ],
  // Any scheme, Telegram hosts and invite paths.
  [/\S*(?:t\.me|telegram\.(?:me|dog)|:\/\/|\btg:|joinchat\/)\S*/gi, '[link]'],
  // Other hosts written without a scheme: `host/path`, `host:port`, `host?query`.
  [/\S*[\p{L}\d-]\.\p{L}{2,}(?::\d|[/?#])\S*/giu, '[link]'],
  // Bare hosts by common zones only: `channels.GetFullChannel` is a method, not an address.
  [
    /\S*[\p{L}\d-]\.(?:com|net|org|io|me|ru|ua|app|dev|link|info|xyz|site|online|pro|co|gg)(?![\p{L}\d_])\S*/giu,
    '[link]',
  ],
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
  let value = raw.slice(0, MAX_SCANNED_LENGTH);
  // Before the length limit, so that a cut cannot hide a half-written secret.
  for (const [pattern, replacement] of PRIVATE_FAILURE_PARTS) {
    value = value.replace(pattern, replacement);
  }
  return sanitizeOperationalError(value, fallback);
}
