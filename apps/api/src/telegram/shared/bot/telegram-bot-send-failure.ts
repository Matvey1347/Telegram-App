/** Failures of opening the connection: no byte of the request has left. */
const NOT_CONNECTED = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);
const SEND_METHODS = /^(send(?!ChatAction)|copyMessage|forwardMessage)/;

type Cause = { code?: unknown; syscall?: unknown; errors?: unknown };

function neverConnected(cause: Cause | undefined): boolean {
  if (!cause) return false;
  // Several addresses of one host: every one of them has to fail this way.
  if (Array.isArray(cause.errors) && cause.errors.length)
    return (cause.errors as Cause[]).every(neverConnected);
  return cause.syscall === 'connect' || NOT_CONNECTED.has(String(cause.code));
}

/**
 * Marks a send that provably never reached Telegram, so the send journal retries
 * it. A reset, a lost or unreadable response stays untouched and UNKNOWN.
 */
export function classifyBotSendFailure(method: string, error: unknown) {
  if (
    !SEND_METHODS.test(method) ||
    !(error instanceof TypeError) ||
    !neverConnected(error.cause as Cause | undefined)
  )
    return error;
  return Object.assign(error, {
    explicitRejected: true,
    notSent: true,
    errorCode: 408,
  });
}

/** Names and codes only: a message or URL could carry the token or post text. */
export function describeSendFailure(error: unknown) {
  const { name, errorCode, cause } = (error ?? {}) as {
    name?: string;
    errorCode?: number;
    cause?: { code?: unknown; name?: string };
  };
  return `error=${name ?? 'unknown'} cause=${String(cause?.code ?? cause?.name ?? '-')} code=${errorCode ?? '-'}`;
}
