import { TelegramExpectedIdentityMismatch } from '@api/telegram/shared/mtproto/telegram-mtproto-expected-identity';
import { ConflictException } from '@nestjs/common';
import type { TelegramCrmMtprotoHandle } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { TelegramCrmMtprotoAdapter } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.adapter';
import { TelegramCrmAccountSessionService } from './telegram-crm-account-session.service';
import {
  crmRuntimeSessionKey,
  sameCrmRuntimeSession,
  type TelegramCrmManagedAccount,
} from './telegram-crm-runtime.policy';

/** Existing ordinary CRM manual-operation fallback, unchanged by Discovery. */
export async function withCrmAccountHandle<T>(input: {
  workspaceId: string;
  accountId: string;
  purpose: 'sync' | 'send';
  blocked: boolean;
  isBlocked?: () => boolean;
  sessions: TelegramCrmAccountSessionService;
  adapter: TelegramCrmMtprotoAdapter;
  getManaged: (id: string) => TelegramCrmManagedAccount | undefined;
  operation: (handle: TelegramCrmMtprotoHandle) => Promise<T>;
  expectedAccountBinding?: string;
}) {
  if (input.blocked)
    throw new ConflictException(
      'Telegram CRM runtime is active in another application instance. Retry shortly.',
    );
  const resolved =
    input.purpose === 'sync'
      ? await input.sessions.requireForSync(input.workspaceId, input.accountId)
      : await input.sessions.requireForSend(input.workspaceId, input.accountId);
  if (
    input.expectedAccountBinding &&
    crmRuntimeSessionKey(resolved.row) !== input.expectedAccountBinding
  )
    throw new ConflictException('CRM_SYNC_ACCOUNT_CHANGED');
  const managed = input.getManaged(input.accountId);
  if (managed?.connecting) await managed.connecting;
  if (managed?.handle) {
    if (
      input.expectedAccountBinding &&
      !sameCrmRuntimeSession(managed.account, resolved.row)
    )
      throw new ConflictException('CRM_SYNC_RUNTIME_SESSION_CHANGED');
    const handle = managed.handle;
    if (input.expectedAccountBinding) {
      if (!resolved.row.telegramUserId || !handle.assertExpectedSender)
        throw new ConflictException('CRM_SYNC_SENDER_UNVERIFIED');
      try {
        await handle.assertExpectedSender(resolved.row.telegramUserId);
      } catch (error) {
        if (error instanceof TelegramExpectedIdentityMismatch)
          throw new ConflictException('CRM_SYNC_SENDER_UNVERIFIED');
        throw error;
      }
      if (
        input.isBlocked?.() ||
        input.getManaged(input.accountId)?.handle !== handle
      )
        throw new ConflictException('CRM_SYNC_RUNTIME_HANDLE_UNAVAILABLE');
    }
    return input.operation(handle);
  }
  if (input.expectedAccountBinding)
    throw new ConflictException('CRM_SYNC_RUNTIME_HANDLE_UNAVAILABLE');
  const handle = await input.adapter.open(resolved.credentials);
  try {
    return await input.operation(handle);
  } finally {
    await handle.close();
  }
}
