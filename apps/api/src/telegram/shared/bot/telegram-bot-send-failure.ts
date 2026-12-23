const SEND_METHODS = /^(send(?!ChatAction)|copyMessage|forwardMessage)/;

type Cause = { code?: unknown; syscall?: unknown; errors?: unknown };

/**
 * Only the connection phase proves that no byte of the request has left: the
 * same codes on a read or write of an open socket prove nothing.
 */
function neverConnected(cause: Cause | undefined): boolean {
  if (!cause) return false;
  // Several addresses of one host: every one of them has to fail this way.
  if (Array.isArray(cause.errors) && cause.errors.length)
    return (cause.errors as Cause[]).every(neverConnected);
  return (
    cause.syscall === 'connect' ||
    cause.syscall === 'getaddrinfo' ||
    cause.code === 'UND_ERR_CONNECT_TIMEOUT'
  );
}

/**
 * A followed redirect could fail to connect after Telegram already got the
 * request, so a send never follows one.
 */
export function botSendRedirect(method: string) {
  return SEND_METHODS.test(method) ? { redirect: 'error' as const } : {};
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

/** An unreadable answer (a gateway page) keeps its status for the log. */
export function keepHttpStatus(httpStatus: number) {
  return (error: Error): never => {
    throw Object.assign(error, { httpStatus });
  };
}

/** Numbers and constant-like codes only, never free text. */
function knownCode(code: unknown) {
  return /^[A-Z0-9_]{1,40}$/.test(String(code)) ? String(code) : undefined;
}

/** Error class names only: a name is just another writable string. */
function knownName(name: unknown) {
  return /^[A-Za-z]{0,40}Error$/.test(String(name)) ? String(name) : undefined;
}

/** Names and codes only: a message or URL could carry the token or post text. */
export function describeSendFailure(error: unknown) {
  const { name, code, errorCode, httpStatus, cause } = (error ?? {}) as {
    name?: unknown;
    code?: unknown;
    errorCode?: number;
    httpStatus?: number;
    cause?: { code?: unknown; name?: unknown };
  };
  return `error=${knownName(name) ?? 'unknown'} cause=${knownCode(cause?.code) ?? knownName(cause?.name) ?? '-'} code=${errorCode ?? knownCode(code) ?? '-'} status=${httpStatus ?? '-'}`;
}
