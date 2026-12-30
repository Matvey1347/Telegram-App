import { ConflictException } from '@nestjs/common';
import type { TelegramCrmMtprotoHandle } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { TelegramCrmMtprotoAdapter } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.adapter';
import { TelegramCrmAccountSessionService } from './telegram-crm-account-session.service';
import type { CrmTemporaryConnections } from './telegram-crm-temporary-connections';
import type { TelegramCrmManagedAccount } from './telegram-crm-runtime.policy';

/** For a while after a deploy the previous instance still owns Telegram. */
export const CRM_RUNTIME_ELSEWHERE =
  'Telegram CRM runtime is active in another application instance. Retry shortly.';

/**
 * The account is fine, but this process does not hold its connection: the
 * previous instance still does, or it is being opened. The same request works
 * later. A disconnected account gets the same message without this class.
 */
export class CrmAccountNotReadyHere extends ConflictException {}

/** Existing ordinary CRM manual-operation fallback, unchanged by Discovery. */
export async function withCrmAccountHandle<T>(input: {
  workspaceId: string;
  accountId: string;
  purpose: 'sync' | 'send' | 'local-manual';
  isBlocked: () => boolean;
  temporaryConnections: CrmTemporaryConnections;
  sessions: TelegramCrmAccountSessionService;
  adapter: TelegramCrmMtprotoAdapter;
  getManaged: (id: string) => TelegramCrmManagedAccount | undefined;
  operation: (handle: TelegramCrmMtprotoHandle) => Promise<T>;
}) {
  const checkOwnership = () => { if (input.isBlocked()) throw new ConflictException(CRM_RUNTIME_ELSEWHERE); };
  checkOwnership();
  const resolved =
    input.purpose === 'local-manual'
      ? await input.sessions.requireForLocalManual(
          input.workspaceId,
          input.accountId,
        )
      : input.purpose === 'sync'
        ? await input.sessions.requireForSync(
            input.workspaceId,
            input.accountId,
          )
        : await input.sessions.requireForSend(
            input.workspaceId,
            input.accountId,
          );
  checkOwnership();
  let managed = input.getManaged(input.accountId);
  if (managed?.handle) return input.operation(managed.handle);
  if (managed?.connecting) await managed.connecting;
  checkOwnership();
  managed = input.getManaged(input.accountId);
  if (managed?.handle) return input.operation(managed.handle);
  return input.temporaryConnections.use(
    (signal) => input.adapter.open(resolved.credentials, signal),
    checkOwnership,
    input.operation,
  );
}
