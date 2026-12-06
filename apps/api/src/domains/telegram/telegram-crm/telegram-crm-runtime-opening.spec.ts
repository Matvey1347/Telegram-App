import { TelegramClient } from 'telegram';
import {
  createTelegramMtprotoSession,
  closeTelegramMtprotoSession,
} from '@api/telegram/shared/mtproto/telegram-mtproto-session.factory';
import { TelegramCrmMtprotoAdapter } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.adapter';
import { TelegramAccountRuntimeNotifier } from '../../../common/telegram-account-runtime-notifier.service';
import { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';

jest.mock('telegram', () => ({
  ...jest.requireActual<typeof import('telegram')>('telegram'),
  TelegramClient: jest.fn(),
}));
jest.mock('telegram/sessions', () => ({ StringSession: jest.fn() }));
jest.mock('../../../config/deployment-config', () => ({
  ...jest.requireActual<typeof import('../../../config/deployment-config')>(
    '../../../config/deployment-config',
  ),
  crmRuntimeEnabled: () => true,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('CRM pending physical session drain', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('drains a shared physical transport before releasing a connected runtime owner', async () => {
    const close = deferred<void>();
    const started = deferred<void>();
    const physical = {
      connect: jest.fn().mockResolvedValue(true),
      destroy: jest.fn(() => {
        started.resolve();
        return close.promise;
      }),
      disconnect: jest.fn(),
      addEventHandler: jest.fn(),
      removeEventHandler: jest.fn(),
    };
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const credentials = {
      apiId: '123',
      apiHash: 'synthetic',
      session: 'connected-crm-shared',
    };
    const lease = {
      acquire: jest.fn().mockResolvedValue(true),
      startRenewing: jest.fn(),
      release: jest.fn().mockResolvedValue(undefined),
    };
    const sessions = {
      startupAccounts: jest
        .fn()
        .mockResolvedValue([{ id: 'account', workspaceId: 'workspace' }]),
      credentials: jest.fn().mockReturnValue(credentials),
    };
    const manager = new TelegramCrmRuntimeManager(
      {} as never,
      sessions as never,
      new TelegramCrmMtprotoAdapter(),
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {
        recover: jest.fn().mockResolvedValue({
          outcome: 'SUCCESS',
          checkpoint: { pts: 1, qts: 0, date: 1, seq: 1 },
        }),
      } as never,
      undefined,
      undefined,
      lease as never,
    );
    await manager.onApplicationBootstrap();
    const sibling = await createTelegramMtprotoSession(credentials);
    const shutdown = manager.onApplicationShutdown();
    await started.promise;
    expect(physical.connect).toHaveBeenCalledTimes(1);
    expect(lease.release).not.toHaveBeenCalled();
    expect(() => sibling.connect()).toThrow('closed');
    close.resolve();
    await shutdown;
    expect(lease.release).toHaveBeenCalledTimes(1);
    await closeTelegramMtprotoSession(sibling);
    expect(physical.destroy).toHaveBeenCalledTimes(1);
  });

  it.each(['shutdown', 'timeout', 'lease loss', 'failed close'] as const)(
    'retains runtime ownership until late physical open is closed after %s',
    async (reason) => {
      jest.useFakeTimers();
      const entered = deferred<void>();
      const connect = deferred<boolean>();
      const close = deferred<void>();
      const finalCloseEntered = deferred<void>();
      const physical = {
        connect: jest.fn(() => {
          entered.resolve();
          return connect.promise;
        }),
        destroy: jest
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockImplementationOnce(() => {
            finalCloseEntered.resolve();
            return close.promise;
          }),
        disconnect: jest.fn(),
      };
      jest.mocked(TelegramClient).mockImplementation(() => physical as never);
      let lost!: () => void;
      const lease = {
        acquire: jest.fn().mockResolvedValue(true),
        startRenewing: jest.fn((onLost: () => void) => {
          lost = onLost;
        }),
        release: jest.fn().mockResolvedValue(undefined),
      };
      const account = { id: 'account', workspaceId: 'workspace' };
      const sessions = {
        startupAccounts: jest.fn().mockResolvedValue([account]),
        credentials: jest.fn().mockReturnValue({
          apiId: '123',
          apiHash: 'synthetic',
          session: 'pending-crm-' + reason,
        }),
      };
      const adapter = new TelegramCrmMtprotoAdapter();
      const open = jest.spyOn(adapter, 'open');
      const manager = new TelegramCrmRuntimeManager(
        {} as never,
        sessions as never,
        adapter,
        {} as never,
        new TelegramAccountRuntimeNotifier(),
        {} as never,
        undefined,
        undefined,
        lease as never,
      );
      const startup = manager.onApplicationBootstrap();
      await entered.promise;
      await jest.advanceTimersByTimeAsync(3_000);
      await startup;
      if (reason === 'timeout') {
        await jest.advanceTimersByTimeAsync(72_000);
        expect(open).toHaveBeenCalledTimes(1);
      }
      if (reason === 'lease loss') lost();
      const shutdown = manager.onApplicationShutdown();
      const completed =
        reason === 'failed close'
          ? expect(shutdown).rejects.toThrow('shutdown could not be confirmed')
          : expect(shutdown).resolves.toBeUndefined();
      await jest.advanceTimersByTimeAsync(0);
      const releasedBeforeConnectSettled = lease.release.mock.calls.length;
      connect.resolve(true);
      await finalCloseEntered.promise;
      await jest.advanceTimersByTimeAsync(0);
      const releasedBeforePhysicalClose = lease.release.mock.calls.length;
      if (reason === 'failed close') close.reject(new Error('destroy failed'));
      else close.resolve();
      await completed;
      expect(releasedBeforeConnectSettled).toBe(0);
      expect(releasedBeforePhysicalClose).toBe(0);
      expect(physical.destroy).toHaveBeenCalledTimes(2);
      expect(lease.release).toHaveBeenCalledTimes(
        reason === 'failed close' ? 0 : 1,
      );
    },
  );
});
