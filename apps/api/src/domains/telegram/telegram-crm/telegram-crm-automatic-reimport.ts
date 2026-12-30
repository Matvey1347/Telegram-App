import type { ModuleRef } from '@nestjs/core';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { TelegramCrmInitialSyncService } from './telegram-crm-initial-sync.service';
import type { TelegramCrmManagedAccount } from './telegram-crm-runtime.policy';

export function createCrmInitialSyncResolver(moduleRef?: ModuleRef) {
  if (!moduleRef) return undefined;
  return {
    runAutomatic: async (
      ...args: Parameters<TelegramCrmInitialSyncService['runAutomatic']>
    ) => {
      const sync = await resolveForWorkspace(
        moduleRef,
        TelegramCrmInitialSyncService,
        args[0],
      );
      await sync.runAutomatic(...args);
    },
  };
}

export function scheduleCrmReimport(input: {
  managed: TelegramCrmManagedAccount;
  generation: number;
  initialSync?: Pick<TelegramCrmInitialSyncService, 'runAutomatic'>;
  isOwned: () => boolean;
  onRecovered: () => void;
  onFailure: (error: unknown) => Promise<void>;
}) {
  const { managed, generation } = input;
  const handle = managed.handle;
  const isCurrent = () =>
    input.isOwned() &&
    managed.generation === generation &&
    managed.handle === handle &&
    Boolean(handle);
  managed.reimporting = true;
  managed.reimportAttempt = Math.min((managed.reimportAttempt ?? 0) + 1, 5);
  const delay =
    managed.reimportAttempt === 1
      ? 0
      : Math.min(300_000, 30_000 * 2 ** (managed.reimportAttempt - 2));
  const timer = setTimeout(() => {
    void (async () => {
      try {
        if (!isCurrent()) return;
        if (!input.initialSync)
          throw new Error('CRM initial sync is unavailable');
        await input.initialSync.runAutomatic(
          managed.account.workspaceId,
          managed.account.id,
          isCurrent,
        );
        if (isCurrent()) {
          managed.reimporting = false;
          managed.recoveryRequested = false;
          input.onRecovered();
        }
      } catch (error) {
        if (isCurrent()) await input.onFailure(error);
      } finally {
        if (managed.generation === generation) managed.reimporting = false;
      }
    })();
  }, delay);
  timer.unref?.();
}
