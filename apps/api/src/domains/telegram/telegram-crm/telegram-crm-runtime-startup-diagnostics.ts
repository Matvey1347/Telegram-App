import type { Logger } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { crmRuntimeDiagnosticFlags } from '../../../config/deployment-config';
import type { CrmRuntimeAccount } from './telegram-crm-account-session.service';
import { TelegramCrmInitialSyncService } from './telegram-crm-initial-sync.service';

export async function prepareCrmRuntimeStartup(input: {
  logger: Logger;
  runtimeEnabled: boolean;
  leaseServicePresent: boolean;
  moduleRef?: ModuleRef;
  readAccounts: () => Promise<CrmRuntimeAccount[]>;
  limit: number;
  acquire: () => Promise<boolean>;
}) {
  let initialSyncPresent = false;
  let leaseAcquired = false;
  let accounts: CrmRuntimeAccount[] | undefined;
  try {
    try {
      initialSyncPresent = Boolean(
        input.moduleRef?.introspect(TelegramCrmInitialSyncService),
      );
    } catch {
      /* Missing provider. */
    }
    try {
      accounts = await input.readAccounts();
    } catch (error) {
      if (input.runtimeEnabled) throw error;
      return { accounts: [], leaseAcquired: false };
    }
    if (!input.runtimeEnabled) return { accounts, leaseAcquired };
    if (!input.leaseServicePresent)
      throw new Error('CRM runtime lease is unavailable');
    if (accounts.length > 0 && accounts.length <= input.limit)
      leaseAcquired = await input.acquire();
    return { accounts, leaseAcquired };
  } finally {
    input.logger.warn(
      `Telegram CRM runtime startup ${JSON.stringify({
        runtimeEnabled: input.runtimeEnabled,
        ...crmRuntimeDiagnosticFlags(),
        leaseServicePresent: input.leaseServicePresent,
        initialSyncPresent,
        accounts: accounts?.length ?? -1,
        leaseAcquired,
      })}`,
    );
  }
}
