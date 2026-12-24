import type {
  ExportedInvitePayload,
  TelegramLongLike,
} from './telegram-mtproto-client-types';

/** Pure value and error helpers used by TelegramMtprotoClient (no Telegram calls). */

export function toFiniteNumber(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value === 'object') {
    const candidate = (value as any).value ?? (value as any).low ?? null;
    if (candidate != null) return toFiniteNumber(candidate);
  }
  return null;
}

export function toTelegramDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  const numeric = toFiniteNumber(value);
  if (numeric == null) return null;
  // Telegram date fields are often unix seconds; detect and normalize.
  const millis = numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function isTelegramLongLike(value: unknown): value is TelegramLongLike {
  if (value == null) return false;
  if (typeof value === 'bigint') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.trim().length > 0;
  return (
    typeof value === 'object' &&
    typeof (value as { toString?: unknown }).toString === 'function'
  );
}

export function telegramLongToString(value: unknown) {
  if (!isTelegramLongLike(value)) return null;
  const rendered = value.toString().trim();
  return rendered ? rendered : null;
}

export function errorSummary(error: unknown) {
  if (!error || typeof error !== 'object') {
    return { message: String(error || 'unknown error') };
  }
  return {
    name: (error as any).name || null,
    message: (error as any).message || null,
    errorMessage: (error as any).errorMessage || null,
    errorCode: (error as any).errorCode || null,
    code: (error as any).code || null,
    seconds: toFiniteNumber((error as any).seconds),
    newDc: toFiniteNumber((error as any).newDc),
    stack:
      typeof (error as any).stack === 'string' ? (error as any).stack : null,
  };
}

export function toJsonSafe(value: unknown): unknown {
  if (
    value == null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (Array.isArray(value)) return value.map((item) => toJsonSafe(item));
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (typeof item !== 'function') result[key] = toJsonSafe(item);
    }
    return result;
  }
  return null;
}

export function getErrorProperty(error: unknown, property: string) {
  if (!error || typeof error !== 'object') return null;
  return (error as Record<string, unknown>)[property];
}

export function getTelegramErrorCode(error: unknown) {
  return String(
    getErrorProperty(error, 'errorMessage') ||
      getErrorProperty(error, 'message') ||
      'UNKNOWN_ERROR',
  );
}

export function unwrapExportedChatInvite(
  invite: unknown,
): ExportedInvitePayload | null {
  if (!invite || typeof invite !== 'object') {
    return null;
  }

  const raw = invite as ExportedInvitePayload;

  if (typeof raw.link === 'string' && raw.link.trim()) {
    return raw;
  }

  const nestedCandidates = [raw.newInvite, raw.invite];
  for (const candidate of nestedCandidates) {
    if (
      candidate &&
      typeof candidate === 'object' &&
      typeof (candidate as { link?: unknown }).link === 'string' &&
      String((candidate as { link?: unknown }).link || '').trim()
    ) {
      return candidate;
    }
  }

  return raw;
}
