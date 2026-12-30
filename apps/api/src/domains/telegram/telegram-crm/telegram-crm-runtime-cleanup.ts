import type { TelegramCrmManagedAccount } from './telegram-crm-runtime.policy';
import type { CrmTemporaryConnections } from './telegram-crm-temporary-connections';

/** Wait for opened and still-opening transports before giving up ownership. */
export function stopCrmRuntimeTransports(
  accounts: Iterable<TelegramCrmManagedAccount>,
  stop: (accountId: string) => Promise<void>,
  temporary: CrmTemporaryConnections,
  waitForOpenings = true,
) {
  const managed = [...accounts];
  return Promise.allSettled([
    ...managed.map((account) => stop(account.account.id)),
    ...(waitForOpenings
      ? managed.flatMap((account) => (account.opening ? [account.opening] : []))
      : []),
    temporary.closeAll(waitForOpenings),
  ]);
}

export async function shutdownCrmRuntime(input: {
  accounts: () => Iterable<TelegramCrmManagedAccount>;
  stop: (accountId: string) => Promise<void>;
  temporary: CrmTemporaryConnections;
  reacquiring?: Promise<boolean>;
  retryTimer?: NodeJS.Timeout;
  subscription?: { unsubscribe(): void };
  lease?: { release(): Promise<void>; stopRenewing?(): void };
}) {
  if (input.retryTimer) clearTimeout(input.retryTimer);
  input.subscription?.unsubscribe();
  await input.reacquiring?.catch(() => false);
  const accounts = [...input.accounts()];
  const opening =
    accounts.some((account) => Boolean(account.opening)) ||
    input.temporary.hasPendingOpening;
  const stopped = await stopCrmRuntimeTransports(
    accounts,
    input.stop,
    input.temporary,
    false,
  );
  if (stopped.some((result) => result.status === 'rejected'))
    throw new Error('CRM runtime transport did not close');
  if (opening) input.lease?.stopRenewing?.();
  else await input.lease?.release();
}
