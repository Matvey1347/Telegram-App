import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type {
  TelegramCrmMtprotoCheckpoint,
  TelegramCrmMtprotoHandle,
  TelegramCrmMtprotoUpdate,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { TelegramSessionCloseError } from '@api/telegram/shared/mtproto/telegram-mtproto-session-pool';
import type { CrmRuntimeAccount } from './telegram-crm-account-session.service';

export const CRM_RUNTIME_POLICY = {
  startupAccountLimit: 100,
  connectConcurrency: 5,
  // HTTP availability must not depend on an external MTProto transport. A
  // connection can continue/retry after this short startup budget expires.
  startupHttpReadyBudgetMs: 3_000,
  connectTimeoutMs: 15_000,
  updateQueueLimit: 256,
  globalQueueLimit: 4_096,
  updateBatchLimit: 100,
  updateFlushMs: 50,
} as const;

export type TelegramCrmManagedAccount = {
  account: CrmRuntimeAccount;
  generation: number;
  abort: AbortController;
  handle?: TelegramCrmMtprotoHandle;
  openingHandle?: TelegramCrmMtprotoHandle;
  opening?: Promise<void>;
  connecting?: Promise<void>;
  detach?: () => void;
  queue: TelegramCrmMtprotoUpdate[];
  flushTimer?: NodeJS.Timeout;
  retryTimer?: NodeJS.Timeout;
  retryAttempt: number;
  lastPts?: number;
  checkpoint?: TelegramCrmMtprotoCheckpoint;
  flushing: boolean;
  recovering: boolean;
  recoveryRequested: boolean;
  folderFence?: Promise<void>;
};

export function sameCrmRuntimeSession(
  left: CrmRuntimeAccount,
  right: CrmRuntimeAccount,
) {
  return (
    left.workspaceId === right.workspaceId &&
    left.telegramUserId === right.telegramUserId &&
    left.status === right.status &&
    left.isActive === right.isActive &&
    left.crmSyncEnabled === right.crmSyncEnabled &&
    left.apiId === right.apiId &&
    left.apiHashEncrypted === right.apiHashEncrypted &&
    left.apiHashIv === right.apiHashIv &&
    left.apiHashAuthTag === right.apiHashAuthTag &&
    left.sessionEncrypted === right.sessionEncrypted &&
    left.sessionIv === right.sessionIv &&
    left.sessionAuthTag === right.sessionAuthTag
  );
}

/** Persist a non-secret digest of the exact authorized sender/session. */
export function crmRuntimeSessionKey(row: CrmRuntimeAccount) {
  if (
    !row.telegramUserId ||
    !row.isActive ||
    !row.crmSyncEnabled ||
    row.status !== 'connected' ||
    !row.sessionEncrypted ||
    !row.sessionIv ||
    !row.sessionAuthTag
  )
    throw new ConflictException('CRM_SYNC_ACCOUNT_UNAVAILABLE');
  return createHash('sha256')
    .update(
      JSON.stringify([
        row.workspaceId,
        row.id,
        row.telegramUserId,
        row.status,
        row.isActive,
        row.crmSyncEnabled,
        row.apiId,
        row.apiHashEncrypted,
        row.apiHashIv,
        row.apiHashAuthTag,
        row.sessionEncrypted,
        row.sessionIv,
        row.sessionAuthTag,
      ]),
    )
    .digest('hex');
}

// Track transport settlement separately from connection/recovery work, which
// may itself call closeTransport. A timed-out connect still owns its drain.
export function trackCrmOpening(
  account: TelegramCrmManagedAccount,
  opening: Promise<TelegramCrmMtprotoHandle>,
  signal: AbortSignal,
) {
  const ready = opening.then(async (handle) => {
    if (signal.aborted) {
      try {
        await handle.close();
      } catch {
        throw new TelegramSessionCloseError(
          'Telegram transport shutdown could not be confirmed',
        );
      }
      signal.throwIfAborted();
    }
    account.openingHandle = handle;
    return handle;
  });
  const drain = ready.then(
    () => undefined,
    (error: unknown) => {
      if (error instanceof TelegramSessionCloseError) throw error;
    },
  );
  account.opening = drain;
  // Retain failed closure proof so stop/retry cannot release ownership.
  void drain.then(
    () => {
      if (account.opening === drain) account.opening = undefined;
    },
    () => undefined,
  );
  return ready;
}

export async function closeCrmTransport(account: TelegramCrmManagedAccount) {
  if (account.opening) await account.opening;
  account.detach?.();
  account.detach = undefined;
  const handle = account.handle ?? account.openingHandle;
  account.handle = undefined;
  account.openingHandle = undefined;
  if (handle) await handle.close();
}
