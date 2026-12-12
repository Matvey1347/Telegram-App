import {
  getTelegramFloodWaitSeconds,
  isRevokedTelegramSessionError,
} from './telegram-session-errors';

/** Telegram's public RPC error constants, e.g. CHANNEL_INVALID. */
const RPC_CODE = /^(?=.{3,64}$)[A-Z]+(?:_[A-Z0-9]+)+$/;
const ERROR_NAME = /^[A-Za-z]{1,40}$/;
const KNOWN_MESSAGES: ReadonlyArray<readonly [RegExp, string]> = [
  [/Could not resolve the Telegram channel/i, 'CHANNEL_UNRESOLVED'],
  [/no longer has posting rights/i, 'POSTING_RIGHTS_MISSING'],
  [/no longer has deletion rights/i, 'DELETION_RIGHTS_MISSING'],
  [/timed out after \d+ms/i, 'TIMEOUT'],
];

/**
 * Bounded class of a failed Telegram read, for logs and read-only evidence.
 * It never returns the exception text: transport and decryption errors can
 * carry session material.
 */
export function telegramReadFailureClass(error: unknown): string {
  if (isRevokedTelegramSessionError(error)) return 'SESSION_REVOKED';
  if (getTelegramFloodWaitSeconds(error)) return 'FLOOD_WAIT';
  const record =
    error && typeof error === 'object'
      ? (error as Record<string, unknown>)
      : {};
  const code =
    typeof record.errorMessage === 'string' ? record.errorMessage.trim() : '';
  if (RPC_CODE.test(code)) return `RPC_${code}`;
  const message = typeof record.message === 'string' ? record.message : '';
  const known = KNOWN_MESSAGES.find(([pattern]) => pattern.test(message));
  if (known) return known[1];
  const name = error instanceof Error ? error.constructor.name : '';
  return ERROR_NAME.test(name) ? `UNCLASSIFIED_${name}` : 'UNCLASSIFIED';
}
