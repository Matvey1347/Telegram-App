import { Logger } from '@nestjs/common';
import { TelegramAccountRuntimeNotifier } from '../../../common/telegram-account-runtime-notifier.service';
import type {
  TelegramCrmMtprotoHandle,
  TelegramCrmMtprotoUpdate,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import type { CrmRuntimeAccount } from './telegram-crm-account-session.service';
import { TelegramOperatorSessionHandoff } from '@api/telegram/shared/mtproto/telegram-mtproto-session-pool';
import { CrmAccountNotReadyHere } from './telegram-crm-runtime-operations';
import { TelegramCrmInitialSyncService } from './telegram-crm-initial-sync.service';
import { TelegramCrmRuntimeManager as NestRuntimeManager } from './telegram-crm-runtime-manager.service';

// Direct-construction tests use an explicit in-memory lease; production Nest requires the real provider.
class TelegramCrmRuntimeManager extends NestRuntimeManager {
  constructor(...args: ConstructorParameters<typeof NestRuntimeManager>) {
    args[8] ??= { acquire: jest.fn().mockResolvedValue(true), startRenewing: jest.fn(), release: jest.fn() } as never;
    const sync = args[11] as unknown as { runAutomatic?: unknown } | undefined;
    if (sync?.runAutomatic) args[11] = { registerRequestByContextId: jest.fn(), resolve: jest.fn().mockResolvedValue(sync) } as never;
    super(...args);
  }
}

// Runtime behavior is tested as the owner, independent of a developer's relay environment.
jest.mock('../../../config/deployment-config', () => ({
  ...jest.requireActual<typeof import('../../../config/deployment-config')>(
    '../../../config/deployment-config',
  ),
  crmRuntimeEnabled: () =>
    jest
      .requireActual<
        typeof import('../../../config/deployment-config')
      >('../../../config/deployment-config')
      .crmRuntimeEnabled({
        ...process.env,
        CRM_RUNTIME_PROXY_URL: undefined,
        CRM_RUNTIME_OWNER_API_PORT: undefined,
      }),
}));

const callArgument = (mock: { mock: { calls: unknown[][] } }): unknown =>
  mock.mock.calls[0]?.[0];

const account = {
  id: 'account-1',
  workspaceId: 'workspace-1',
  apiId: '1',
  apiHashEncrypted: 'hash',
  apiHashIv: 'iv',
  apiHashAuthTag: 'tag',
  sessionEncrypted: 'session',
  sessionIv: 'session-iv',
  sessionAuthTag: 'session-tag',
  status: 'connected',
  label: '@account',
  assignedMemberId: 'member-1',
  createdByUserId: null,
  isActive: true,
  crmSyncEnabled: true,
  crmSendEnabled: true,
  telegramUserId: '42',
  photoUrl: 'https://cdn.example/mtproto.jpg',
  lastErrorMessage: null,
} as const satisfies CrmRuntimeAccount;

describe('TelegramCrmRuntimeManager', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does not abort an established connection when recovery exceeds the connect deadline', async () => {
    jest.useFakeTimers();
    let finishRecovery!: (value: unknown) => void;
    const recoveryResult = new Promise((resolve) => { finishRecovery = resolve; });
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      credentials: jest.fn().mockReturnValue({ apiId: '1', apiHash: 'hash', session: 'session' }),
    };
    const handle = { onUpdate: jest.fn().mockReturnValue(jest.fn()), close: jest.fn().mockResolvedValue(undefined) };
    const adapter = { open: jest.fn((_credentials: unknown, _signal?: AbortSignal) => Promise.resolve(handle)) };
    const recovery = { recover: jest.fn().mockReturnValue(recoveryResult) };
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      sessions as never, adapter as never, {} as never,
      new TelegramAccountRuntimeNotifier(), recovery as never,
    );
    const startup = manager.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(15_001);
    expect(recovery.recover).toHaveBeenCalled();
    expect((adapter.open.mock.calls[0][1] as AbortSignal).aborted).toBe(false);
    finishRecovery({ outcome: 'SUCCESS', checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 } });
    await startup;
    await manager.onApplicationShutdown();
  });

  it('uses one bounded startup query, deduplicates wakes, and closes on OFF', async () => {
    const disabled = { ...account, crmSyncEnabled: false };
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      find: jest
        .fn()
        .mockResolvedValueOnce(account)
        .mockResolvedValue(disabled),
      isLiveEligible: jest.fn((row: CrmRuntimeAccount) => row.crmSyncEnabled),
      credentials: jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    };
    const handle = {
      onUpdate: jest.fn().mockReturnValue(jest.fn()),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const adapter = { open: jest.fn().mockResolvedValue(handle) };
    const recovery = {
      recover: jest.fn().mockResolvedValue({
        outcome: 'SUCCESS',
        checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
      }),
    };
    const notifier = new TelegramAccountRuntimeNotifier();
    const intervalSpy = jest.spyOn(global, 'setInterval');
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      sessions as never,
      adapter,
      {} as never,
      notifier,
      recovery as never,
    );

    await manager.onApplicationBootstrap();
    expect(sessions.startupAccounts).toHaveBeenCalledTimes(1);
    expect(sessions.startupAccounts).toHaveBeenCalledWith(101);
    expect(adapter.open).toHaveBeenCalledTimes(1);
    expect(intervalSpy).not.toHaveBeenCalled();

    await manager.wakeAccount(account.id, account.workspaceId);
    expect(adapter.open).toHaveBeenCalledTimes(1);

    await manager.wakeAccount(account.id, account.workspaceId);
    expect(handle.close).toHaveBeenCalledTimes(1);
    await manager.onApplicationShutdown();
    intervalSpy.mockRestore();
  });

  it('resumes CRM recovery only after the operator releases the session', async () => {
    jest.useFakeTimers();
    const handle = {
      onUpdate: jest
        .fn<() => void, [unknown, (error: Error) => void]>()
        .mockReturnValue(jest.fn()),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const adapter = { open: jest.fn().mockResolvedValue(handle) };
    const recover = jest.fn().mockResolvedValue({
      outcome: 'SUCCESS',
      checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
    });
    const manager = new TelegramCrmRuntimeManager(
      {} as never,
      {
        startupAccounts: async () => [account],
        credentials: jest.fn(),
      } as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      { recover } as never,
    );
    let finish!: () => void;
    const handoff = new TelegramOperatorSessionHandoff(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    try {
      await manager.onApplicationBootstrap();
      handle.onUpdate.mock.calls[0][1](handoff);
      await jest.advanceTimersByTimeAsync(15_000);
      expect(handle.close).toHaveBeenCalledTimes(1);
      expect(adapter.open).toHaveBeenCalledTimes(1);

      finish();
      await jest.advanceTimersByTimeAsync(2_000);
      expect(adapter.open).toHaveBeenCalledTimes(2);
      expect(recover).toHaveBeenCalledTimes(2);
    } finally {
      finish();
      await manager.onApplicationShutdown();
    }
  });

  it('replaces the live transport when encrypted API credentials rotate', async () => {
    const rotated = { ...account, apiHashEncrypted: 'hash-rotated' };
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      find: jest.fn().mockResolvedValue(rotated),
      isLiveEligible: jest.fn().mockReturnValue(true),
      credentials: jest.fn((row: CrmRuntimeAccount) => ({
        apiId: row.apiId,
        apiHash: row.apiHashEncrypted,
        session: row.sessionEncrypted ?? '',
      })),
    };
    const oldHandle = {
      onUpdate: jest.fn().mockReturnValue(jest.fn()),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const rotatedHandle = {
      onUpdate: jest.fn().mockReturnValue(jest.fn()),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const adapter = {
      open: jest
        .fn()
        .mockResolvedValueOnce(oldHandle)
        .mockResolvedValueOnce(rotatedHandle),
    };
    const recovery = {
      recover: jest.fn().mockResolvedValue({
        outcome: 'SUCCESS',
        checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
      }),
    };
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      sessions as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      recovery as never,
    );

    await manager.onApplicationBootstrap();
    await manager.wakeAccount(account.id, account.workspaceId);

    expect(oldHandle.close).toHaveBeenCalledTimes(1);
    expect(adapter.open).toHaveBeenCalledTimes(2);
    expect(adapter.open).toHaveBeenLastCalledWith(
      expect.objectContaining({ apiHash: 'hash-rotated' }),
      expect.any(AbortSignal),
    );
    await manager.onApplicationShutdown();
    expect(rotatedHandle.close).toHaveBeenCalledTimes(1);
  });

  it('fails visibly rather than silently ignoring startup overflow', async () => {
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue(Array(101).fill(account)),
    };
    const manager = new TelegramCrmRuntimeManager(
      {} as never,
      sessions as never,
      {} as never,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {} as never,
    );

    await expect(manager.onApplicationBootstrap()).rejects.toThrow(
      'CRM runtime account safety limit exceeded (100)',
    );
    await manager.onApplicationShutdown();
  });

  it('does no recurring database or Telegram work while there are no eligible accounts', async () => {
    jest.useFakeTimers();
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([]),
      find: jest.fn(),
    };
    const adapter = { open: jest.fn() };
    const prisma = {
      telegramUserAccountIntegration: { updateMany: jest.fn() },
    };
    const manager = new TelegramCrmRuntimeManager(
      prisma as never,
      sessions as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {} as never,
    );

    await manager.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(24 * 60 * 60 * 1_000);

    expect(sessions.startupAccounts).toHaveBeenCalledTimes(1);
    expect(sessions.find).not.toHaveBeenCalled();
    expect(adapter.open).not.toHaveBeenCalled();
    expect(
      prisma.telegramUserAccountIntegration.updateMany,
    ).not.toHaveBeenCalled();

    await manager.onApplicationShutdown();
  });

  it('fails closed without a runtime lease provider', async () => {
    const adapter = { open: jest.fn() };
    const manager = new NestRuntimeManager(
      {} as never, { startupAccounts: jest.fn().mockResolvedValue([account]) } as never,
      adapter, {} as never, new TelegramAccountRuntimeNotifier(), {} as never,
    );
    await expect(manager.onApplicationBootstrap()).rejects.toThrow('CRM runtime lease is unavailable');
    expect(adapter.open).not.toHaveBeenCalled();
  });

  it('rejects a manual handle without the lease even before bootstrap', async () => {
    const adapter = { open: jest.fn() };
    const manager = new NestRuntimeManager(
      {} as never, {} as never, adapter, {} as never, new TelegramAccountRuntimeNotifier(), {} as never,
    );
    await expect(manager.withAccountHandle(account.workspaceId, account.id, 'sync', () => Promise.resolve(undefined)))
      .rejects.toThrow('CRM runtime lease is unavailable');
    expect(adapter.open).not.toHaveBeenCalled();
  });

  it('logs one startup diagnostic when another instance owns the lease', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const manager = new TelegramCrmRuntimeManager(
      {} as never, { startupAccounts: jest.fn().mockResolvedValue([account]) } as never, { open: jest.fn() },
      {} as never, new TelegramAccountRuntimeNotifier(), {} as never, undefined, undefined,
      { acquire: jest.fn().mockResolvedValue(false), release: jest.fn() } as never,
    );
    await manager.onApplicationBootstrap();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('Telegram CRM runtime startup');
    await manager.onApplicationShutdown();
  });

  it('does not open a manual handle when the lease is lost during account validation', async () => {
    jest.useFakeTimers();
    let loseLease: (() => void) | undefined;
    let finish!: (value: object) => void;
    const pending = new Promise<object>((resolve) => { finish = resolve; });
    const sessions = { startupAccounts: jest.fn().mockResolvedValue([]), requireForSync: jest.fn().mockReturnValue(pending) };
    const lease = { acquire: jest.fn().mockResolvedValue(true), startRenewing: jest.fn((callback: () => void) => { loseLease = callback; }), release: jest.fn() };
    const adapter = { open: jest.fn().mockResolvedValue({ close: jest.fn() }) };
    const manager = new TelegramCrmRuntimeManager({} as never, sessions as never, adapter, {} as never,
      new TelegramAccountRuntimeNotifier(), {} as never, undefined, undefined, lease as never);
    await manager.onApplicationBootstrap();
    const operation = manager.withAccountHandle(account.workspaceId, account.id, 'sync', () => Promise.resolve(undefined));
    const rejected = expect(operation).rejects.toThrow('another application instance');
    await jest.advanceTimersByTimeAsync(1);
    loseLease?.();
    await jest.advanceTimersByTimeAsync(1);
    finish({ credentials: {} });
    await rejected;
    expect(adapter.open).not.toHaveBeenCalled();
    await manager.onApplicationShutdown();
  });

  it('closes an isolated manual transport when ownership is lost', async () => {
    jest.useFakeTimers();
    let loseLease: (() => void) | undefined;
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const sessions = { startupAccounts: jest.fn().mockResolvedValue([]), requireForSync: jest.fn().mockResolvedValue({ credentials: {} }) };
    const lease = { acquire: jest.fn().mockResolvedValue(true), startRenewing: jest.fn((callback: () => void) => { loseLease = callback; }), release: jest.fn() };
    const handle = { close: jest.fn().mockResolvedValue(undefined) };
    const manager = new TelegramCrmRuntimeManager({} as never, sessions as never, { open: jest.fn().mockResolvedValue(handle) }, {} as never,
      new TelegramAccountRuntimeNotifier(), {} as never, undefined, undefined, lease as never);
    await manager.onApplicationBootstrap();
    const operation = manager.withAccountHandle(account.workspaceId, account.id, 'sync', () => pending);
    await jest.advanceTimersByTimeAsync(1);
    loseLease?.();
    await jest.advanceTimersByTimeAsync(1);
    expect(handle.close).toHaveBeenCalledTimes(1);
    finish();
    await operation;
    await manager.onApplicationShutdown();
  });

  it('closes a manual transport that finishes opening after lease loss', async () => {
    jest.useFakeTimers();
    let loseLease: (() => void) | undefined;
    let finish!: (value: object) => void;
    const opening = new Promise<object>((resolve) => { finish = resolve; });
    const sessions = { startupAccounts: jest.fn().mockResolvedValue([]), requireForSync: jest.fn().mockResolvedValue({ credentials: {} }) };
    const lease = { acquire: jest.fn().mockResolvedValue(true), startRenewing: jest.fn((callback: () => void) => { loseLease = callback; }), release: jest.fn() };
    const handle = { close: jest.fn().mockResolvedValue(undefined) };
    const adapter = { open: jest.fn().mockReturnValue(opening) };
    const manager = new TelegramCrmRuntimeManager({} as never, sessions as never, adapter, {} as never,
      new TelegramAccountRuntimeNotifier(), {} as never, undefined, undefined, lease as never);
    await manager.onApplicationBootstrap();
    const operation = manager.withAccountHandle(account.workspaceId, account.id, 'sync', () => Promise.resolve(undefined));
    const rejected = expect(operation).rejects.toThrow('another application instance');
    await jest.advanceTimersByTimeAsync(1);
    expect(adapter.open).toHaveBeenCalledTimes(1);
    loseLease?.();
    await jest.advanceTimersByTimeAsync(1);
    finish(handle);
    await rejected;
    expect(handle.close).toHaveBeenCalledTimes(1);
    await manager.onApplicationShutdown();
  });

  it('does not open a fallback after the pending managed connection loses its lease', async () => {
    let loseLease: (() => void) | undefined;
    let finish!: (value: object) => void;
    const opening = new Promise<object>((resolve) => { finish = resolve; });
    const sessions = { startupAccounts: jest.fn().mockResolvedValue([account]), credentials: jest.fn(),
      requireForSync: jest.fn().mockResolvedValue({ credentials: {} }) };
    const lease = { acquire: jest.fn().mockResolvedValue(true), startRenewing: jest.fn((callback: () => void) => { loseLease = callback; }), release: jest.fn() };
    const handle = { close: jest.fn().mockResolvedValue(undefined) };
    const adapter = { open: jest.fn().mockReturnValue(opening) };
    const manager = new TelegramCrmRuntimeManager({} as never, sessions as never, adapter, {} as never,
      new TelegramAccountRuntimeNotifier(), {} as never, undefined, undefined, lease as never);
    const startup = manager.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));
    const operation = manager.withAccountHandle(account.workspaceId, account.id, 'sync', () => Promise.resolve(undefined));
    const rejected = expect(operation).rejects.toThrow('another application instance');
    await new Promise((resolve) => setImmediate(resolve));
    loseLease?.();
    await new Promise((resolve) => setImmediate(resolve));
    finish(handle);
    await startup;
    await rejected;
    expect(adapter.open).toHaveBeenCalledTimes(1);
    expect(handle.close).toHaveBeenCalledTimes(1);
    await manager.onApplicationShutdown();
  });

  it('does not acquire a lease after shutdown while account lookup is pending', async () => {
    let finish!: (value: object) => void;
    const pending = new Promise<object>((resolve) => { finish = resolve; });
    const sessions = { startupAccounts: jest.fn().mockResolvedValue([]), find: jest.fn().mockReturnValue(pending), isLiveEligible: jest.fn().mockReturnValue(true) };
    const lease = { acquire: jest.fn().mockResolvedValue(true), startRenewing: jest.fn(), release: jest.fn() };
    const manager = new TelegramCrmRuntimeManager({} as never, sessions as never, { open: jest.fn() }, {} as never,
      new TelegramAccountRuntimeNotifier(), {} as never, undefined, undefined, lease as never);
    await manager.onApplicationBootstrap();
    const wake = manager.wakeAccount(account.id, account.workspaceId);
    await manager.onApplicationShutdown();
    finish(account);
    await wake;
    expect(lease.acquire).not.toHaveBeenCalled();
  });

  it('handles account notification lookup failures without an unhandled rejection', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const notifier = new TelegramAccountRuntimeNotifier();
    const manager = new TelegramCrmRuntimeManager({} as never,
      { startupAccounts: jest.fn().mockResolvedValue([]), find: jest.fn().mockRejectedValue(new Error('database unavailable')) } as never,
      { open: jest.fn() }, {} as never, notifier, {} as never);
    await manager.onApplicationBootstrap();
    warn.mockClear();
    notifier.wake({ workspaceId: account.workspaceId, accountId: account.id, reason: 'updated' } as never);
    await new Promise((resolve) => setImmediate(resolve));
    expect(warn).toHaveBeenCalledWith('Telegram CRM account reconciliation failed.');
    await manager.onApplicationShutdown();
  });

  it('does not open a duplicate MTProto transport when another instance owns the runtime lease', async () => {
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
    };
    const adapter = { open: jest.fn() };
    const lease = {
      acquire: jest.fn().mockResolvedValue(false),
      startRenewing: jest.fn(),
      release: jest.fn(),
    };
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

    await manager.onApplicationBootstrap();

    expect(lease.acquire).toHaveBeenCalledTimes(1);
    expect(adapter.open).not.toHaveBeenCalled();
    await expect(
      manager.withAccountHandle(account.workspaceId, account.id, 'sync', () =>
        Promise.resolve(undefined),
      ),
    ).rejects.toThrow('active in another application instance');
    await manager.onApplicationShutdown();
    expect(lease.release).toHaveBeenCalledTimes(1);
  });

  it('retries a denied startup lease once after its expiry without a request', async () => {
    jest.useFakeTimers();
    const handle = {
      onUpdate: jest.fn().mockReturnValue(jest.fn()),
      close: jest.fn(),
    };
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      credentials: jest
        .fn()
        .mockReturnValue({ apiId: '1', apiHash: 'hash', session: 'session' }),
    };
    const adapter = { open: jest.fn().mockResolvedValue(handle) };
    const lease = {
      acquire: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
      startRenewing: jest.fn(),
      release: jest.fn(),
    };
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      sessions as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {
        recover: jest
          .fn()
          .mockResolvedValue({
            outcome: 'SUCCESS',
            checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
          }),
      } as never,
      undefined,
      undefined,
      lease as never,
    );
    await manager.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(90_999);
    expect(adapter.open).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(lease.acquire).toHaveBeenCalledTimes(2);
    expect(adapter.open).toHaveBeenCalledTimes(1);
    await manager.onApplicationShutdown();
  });

  it('completes a real reimport after taking over the lease', async () => {
    jest.useFakeTimers();
    const list = jest
      .fn()
      .mockResolvedValue({
        dialogs: [],
        scanned: 0,
        nextCursor: null,
        exhausted: true,
      });
    const handle = {
      onUpdate: jest.fn().mockReturnValue(jest.fn()),
      close: jest.fn(),
      listPrivateDialogs: list,
    };
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      credentials: jest.fn(),
      find: jest.fn().mockResolvedValue(account),
      isLiveEligible: jest.fn().mockReturnValue(true),
      requireForSync: jest.fn().mockResolvedValue({ credentials: {} }),
    };
    const lease = {
      acquire: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
      startRenewing: jest.fn(),
      release: jest.fn(),
    };
    const recovery = {
      recover: jest
        .fn()
        .mockResolvedValueOnce({ outcome: 'REIMPORT' })
        .mockResolvedValue({
          outcome: 'SUCCESS',
          checkpoint: { pts: 1, qts: 0, date: 1, seq: 1 },
        }),
    };
    const prisma = {
      telegramUserAccountIntegration: {
        findFirst: jest
          .fn()
          .mockResolvedValue({
            assignedMember: { id: 'm', userId: 'u' },
            crmSyncState: null,
          }),
      },
      telegramCrmAccountSyncState: {
        upsert: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      telegramCrmConversation: { findMany: jest.fn().mockResolvedValue([]) },
    };
    let manager: TelegramCrmRuntimeManager;
    const sync = new TelegramCrmInitialSyncService(
      prisma as never,
      {} as never,
      {
        withAccountHandle: (
          ...args: Parameters<TelegramCrmRuntimeManager['withAccountHandle']>
        ) => manager.withAccountHandle(...args),
        wakeAccount: (
          ...args: Parameters<TelegramCrmRuntimeManager['wakeAccount']>
        ) => manager.wakeAccount(...args),
      } as never,
      {
        importDialogs: jest
          .fn()
          .mockResolvedValue({
            importedPeers: 0,
            importedConversations: 0,
            importedMessages: 0,
          }),
      } as never,
    );
    manager = new TelegramCrmRuntimeManager(
      prisma as never,
      sessions as never,
      { open: jest.fn().mockResolvedValue(handle) },
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      recovery as never,
      undefined,
      undefined,
      lease as never,
      undefined,
      undefined,
      sync as never,
    );
    await manager.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(91_010);
    expect(list).toHaveBeenCalledTimes(1);
    expect(recovery.recover).toHaveBeenCalledTimes(2);
    await manager.onApplicationShutdown();
  });

  it('closes the old transport and retries ownership after a lease renewal failure', async () => {
    jest.useFakeTimers();
    let loseLease: (() => void) | undefined;
    const lease = {
      acquire: jest
        .fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true),
      startRenewing: jest.fn((callback: () => void) => {
        loseLease = callback;
      }),
      release: jest.fn(),
    };
    const handle = {
      onUpdate: jest.fn().mockReturnValue(jest.fn()),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const adapter = { open: jest.fn().mockResolvedValue(handle) };
    const manager = new TelegramCrmRuntimeManager(
      {
        telegramUserAccountIntegration: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      } as never,
      {
        startupAccounts: jest.fn().mockResolvedValue([account]),
        credentials: jest.fn(),
      } as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {
        recover: jest
          .fn()
          .mockResolvedValue({
            outcome: 'SUCCESS',
            checkpoint: { pts: 1, qts: 0, date: 1, seq: 1 },
          }),
      } as never,
      undefined,
      undefined,
      lease as never,
    );
    await manager.onApplicationBootstrap();
    loseLease?.();
    await jest.advanceTimersByTimeAsync(1);
    expect(handle.close).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(182_000);
    expect(lease.acquire).toHaveBeenCalledTimes(3);
    expect(adapter.open).toHaveBeenCalledTimes(2);
    await manager.onApplicationShutdown();
  });

  it('retries ownership after the first account is enabled on an initially empty runtime', async () => {
    jest.useFakeTimers();
    const sessions = { startupAccounts: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([account]), credentials: jest.fn() };
    const lease = { acquire: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true), startRenewing: jest.fn(), release: jest.fn() };
    const handle = { onUpdate: jest.fn().mockReturnValue(jest.fn()), close: jest.fn() };
    const adapter = { open: jest.fn().mockResolvedValue(handle) };
    const manager = new TelegramCrmRuntimeManager(
      {} as never, sessions as never, adapter, {} as never, new TelegramAccountRuntimeNotifier(),
      { recover: jest.fn().mockResolvedValue({ outcome: 'SUCCESS', checkpoint: { pts: 1, qts: 0, date: 1, seq: 1 } }) } as never,
      undefined, undefined, lease as never,
    );
    await manager.onApplicationBootstrap();
    await expect(manager.withAccountHandle(account.workspaceId, account.id, 'sync', () => Promise.resolve(undefined))).rejects.toThrow();
    expect(adapter.open).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(91_010);
    expect(adapter.open).toHaveBeenCalledTimes(1);
    await manager.onApplicationShutdown();
  });

  it('does not reacquire ownership when the old transport failed to close', async () => {
    jest.useFakeTimers();
    let loseLease: (() => void) | undefined;
    const lease = { acquire: jest.fn().mockResolvedValue(true), startRenewing: jest.fn((callback: () => void) => { loseLease = callback; }), release: jest.fn() };
    const handle = { onUpdate: jest.fn().mockReturnValue(jest.fn()), close: jest.fn().mockRejectedValue(new Error('close failed')) };
    const adapter = { open: jest.fn().mockResolvedValue(handle) };
    const manager = new TelegramCrmRuntimeManager(
      {} as never, { startupAccounts: jest.fn().mockResolvedValue([account]), credentials: jest.fn() } as never,
      adapter, {} as never, new TelegramAccountRuntimeNotifier(),
      { recover: jest.fn().mockResolvedValue({ outcome: 'SUCCESS', checkpoint: { pts: 1, qts: 0, date: 1, seq: 1 } }) } as never,
      undefined, undefined, lease as never,
    );
    await manager.onApplicationBootstrap();
    loseLease?.();
    await jest.advanceTimersByTimeAsync(300_000);
    expect(lease.acquire).toHaveBeenCalledTimes(1);
    expect(adapter.open).toHaveBeenCalledTimes(1);
    await manager.onApplicationShutdown();
  });

  it('closes a newly opened handle if lease is lost while folder markers are pending', async () => {
    let loseLease: (() => void) | undefined;
    let finish!: () => void;
    const markers = new Promise<void>((resolve) => { finish = resolve; });
    const lease = { acquire: jest.fn().mockResolvedValue(true), startRenewing: jest.fn((callback: () => void) => { loseLease = callback; }), release: jest.fn() };
    const handle = { onUpdate: jest.fn().mockReturnValue(jest.fn()), close: jest.fn().mockResolvedValue(undefined) };
    const manager = new TelegramCrmRuntimeManager(
      {} as never, { startupAccounts: jest.fn().mockResolvedValue([account]), credentials: jest.fn() } as never,
      { open: jest.fn().mockResolvedValue(handle) }, {} as never, new TelegramAccountRuntimeNotifier(),
      { recover: jest.fn().mockResolvedValue({ outcome: 'SUCCESS', checkpoint: { pts: 1, qts: 0, date: 1, seq: 1 } }) } as never,
      undefined, undefined, lease as never, undefined,
      { waitForMarkers: jest.fn().mockReturnValue(markers), resumePending: jest.fn().mockResolvedValue(undefined) } as never,
    );
    const startup = manager.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));
    loseLease?.();
    await new Promise((resolve) => setImmediate(resolve));
    finish();
    await startup;
    expect(handle.close).toHaveBeenCalledTimes(1);
    expect(handle.onUpdate).not.toHaveBeenCalled();
    await manager.onApplicationShutdown();
  });

  it('does not open later startup batches after lease loss', async () => {
    let loseLease: (() => void) | undefined;
    let finish!: (value: object) => void;
    const opening = new Promise<object>((resolve) => { finish = resolve; });
    const accounts = Array.from({ length: 6 }, (_, index) => ({ ...account, id: `account-${index}` }));
    const lease = { acquire: jest.fn().mockResolvedValue(true), startRenewing: jest.fn((callback: () => void) => { loseLease = callback; }), release: jest.fn() };
    const adapter = { open: jest.fn().mockReturnValue(opening) };
    const manager = new TelegramCrmRuntimeManager(
      {} as never, { startupAccounts: jest.fn().mockResolvedValue(accounts), credentials: jest.fn() } as never,
      adapter, {} as never, new TelegramAccountRuntimeNotifier(), {} as never,
      undefined, undefined, lease as never,
    );
    const startup = manager.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));
    expect(adapter.open).toHaveBeenCalledTimes(5);
    loseLease?.();
    await new Promise((resolve) => setImmediate(resolve));
    finish({ close: jest.fn().mockResolvedValue(undefined) });
    await startup;
    expect(adapter.open).toHaveBeenCalledTimes(5);
    await manager.onApplicationShutdown();
  });

  it('retries takeover after the lease is lost during account startup', async () => {
    jest.useFakeTimers();
    let loseLease: (() => void) | undefined;
    let finish!: (value: object) => void;
    const opening = new Promise<object>((resolve) => { finish = resolve; });
    const accounts = Array.from({ length: 6 }, (_, index) => ({ ...account, id: `account-${index}` }));
    const lease = { acquire: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
      startRenewing: jest.fn((callback: () => void) => { loseLease = callback; }), release: jest.fn() };
    const handle = { onUpdate: jest.fn().mockReturnValue(jest.fn()), close: jest.fn() };
    const adapter = { open: jest.fn() };
    for (let i = 0; i < 5; i++) adapter.open.mockReturnValueOnce(opening);
    adapter.open.mockResolvedValue(handle);
    const manager = new TelegramCrmRuntimeManager(
      {} as never, { startupAccounts: jest.fn().mockResolvedValue(accounts), credentials: jest.fn() } as never,
      adapter, {} as never, new TelegramAccountRuntimeNotifier(),
      { recover: jest.fn().mockResolvedValue({ outcome: 'SUCCESS', checkpoint: { pts: 1, qts: 0, date: 1, seq: 1 } }) } as never,
      undefined, undefined, lease as never,
    );
    await manager.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(91_000);
    expect(adapter.open).toHaveBeenCalledTimes(5);
    loseLease?.();
    await jest.advanceTimersByTimeAsync(1);
    finish(handle);
    await jest.advanceTimersByTimeAsync(91_000);
    expect(adapter.open).toHaveBeenCalledTimes(11);
    await manager.onApplicationShutdown();
  });

  it('recovers all startup accounts when a later notification wins the denied lease', async () => {
    const second = { ...account, id: 'account-2' };
    const sessions = { startupAccounts: jest.fn().mockResolvedValue([account, second]), find: jest.fn().mockResolvedValue(second),
      isLiveEligible: jest.fn().mockReturnValue(true), credentials: jest.fn() };
    const lease = { acquire: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true), startRenewing: jest.fn(), release: jest.fn() };
    const handle = { onUpdate: jest.fn().mockReturnValue(jest.fn()), close: jest.fn() };
    const adapter = { open: jest.fn().mockResolvedValue(handle) };
    const manager = new TelegramCrmRuntimeManager(
      {} as never, sessions as never, adapter, {} as never, new TelegramAccountRuntimeNotifier(),
      { recover: jest.fn().mockResolvedValue({ outcome: 'SUCCESS', checkpoint: { pts: 1, qts: 0, date: 1, seq: 1 } }) } as never,
      undefined, undefined, lease as never,
    );
    await manager.onApplicationBootstrap();
    await manager.wakeAccount(second.id, second.workspaceId);
    expect(adapter.open).toHaveBeenCalledTimes(2);
    await manager.onApplicationShutdown();
  });

  it('cancels the startup lease retry on shutdown', async () => {
    jest.useFakeTimers();
    const lease = {
      acquire: jest.fn().mockResolvedValue(false),
      release: jest.fn(),
    };
    const manager = new TelegramCrmRuntimeManager(
      {} as never,
      { startupAccounts: jest.fn().mockResolvedValue([account]) } as never,
      { open: jest.fn() } as never,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {} as never,
      undefined,
      undefined,
      lease as never,
    );
    await manager.onApplicationBootstrap();
    await manager.onApplicationShutdown();
    await jest.advanceTimersByTimeAsync(100_000);
    expect(lease.acquire).toHaveBeenCalledTimes(1);
  });

  it('keeps retrying a held lease without opening a second transport', async () => {
    jest.useFakeTimers();
    const lease = {
      acquire: jest.fn().mockResolvedValue(false),
      release: jest.fn(),
    };
    const adapter = { open: jest.fn() };
    const manager = new TelegramCrmRuntimeManager(
      {} as never,
      { startupAccounts: jest.fn().mockResolvedValue([account]) } as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {} as never,
      undefined,
      undefined,
      lease as never,
    );
    await manager.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(lease.acquire).toHaveBeenCalledTimes(7);
    expect(adapter.open).not.toHaveBeenCalled();
    await manager.onApplicationShutdown();
  });

  it.each(['inbox', 'lead', 'mixed'] as const)(
    'reacquires after a startup lease conflict for first %s request and shares the recovered handle across concurrent requests',
    async (first) => {
      const handle = {
        onUpdate: jest.fn().mockReturnValue(jest.fn()),
        close: jest.fn(),
        leadDiscovery: {},
      };
      const sessions = {
        startupAccounts: jest.fn().mockResolvedValue([account]),
        requireForSync: jest.fn().mockResolvedValue({ credentials: {} }),
        find: jest.fn().mockResolvedValue(account),
        isLiveEligible: jest.fn().mockReturnValue(true),
        credentials: jest
          .fn()
          .mockReturnValue({ apiId: '1', apiHash: 'hash', session: 'session' }),
      };
      const adapter = { open: jest.fn().mockResolvedValue(handle) };
      const lease = {
        acquire: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
        startRenewing: jest.fn(),
        release: jest.fn(),
      };
      const manager = new TelegramCrmRuntimeManager(
        { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
        sessions as never,
        adapter,
        {} as never,
        new TelegramAccountRuntimeNotifier(),
        {
          recover: jest.fn().mockResolvedValue({
            outcome: 'SUCCESS',
            checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
          }),
        } as never,
        undefined,
        undefined,
        lease as never,
      );
      await manager.onApplicationBootstrap();
      const results = await Promise.all(
        [1, 2].map((index) =>
          first === 'lead' || (first === 'mixed' && index === 1)
            ? manager.withLiveAccountHandle(
                account.workspaceId,
                account.id,
                (current) => Promise.resolve(current),
              )
            : manager.withAccountHandle(
                account.workspaceId,
                account.id,
                'sync',
                (current) => Promise.resolve(current),
              ),
        ),
      );
      expect(results).toEqual([handle, handle]);
      expect(lease.acquire).toHaveBeenCalledTimes(2);
      expect(adapter.open).toHaveBeenCalledTimes(1);
      await manager.onApplicationShutdown();
    },
  );

  it('tells an account that is not connected here yet from a disconnected one', async () => {
    let eligible = true;
    const manager = new TelegramCrmRuntimeManager(
      {} as never,
      {
        startupAccounts: () => Promise.resolve([account]),
        find: () => Promise.resolve(account),
        isLiveEligible: () => eligible,
      } as never,
      {} as never,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {} as never,
      undefined,
      undefined,
      { acquire: () => Promise.resolve(false), release: jest.fn() } as never,
    );
    const refusal = () =>
      manager
        .withLiveAccountHandle(account.workspaceId, account.id, () =>
          Promise.resolve(undefined),
        )
        .catch((error: unknown) => error);
    // Before the start of the runtime, then while another instance owns it.
    expect(await refusal()).toBeInstanceOf(CrmAccountNotReadyHere);
    await manager.onApplicationBootstrap();
    expect(await refusal()).toBeInstanceOf(CrmAccountNotReadyHere);
    eligible = false;
    const disconnected = await refusal();
    expect(disconnected).not.toBeInstanceOf(CrmAccountNotReadyHere);
    expect(disconnected).toMatchObject({
      message: 'LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED',
    });
    await manager.onApplicationShutdown();
  });

  it('does not fail a disabled runtime when the diagnostic account read fails', async () => {
    const previous = process.env.CRM_RUNTIME_ENABLED;
    process.env.CRM_RUNTIME_ENABLED = 'false';
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    try {
      const manager = new TelegramCrmRuntimeManager(
        {} as never, { startupAccounts: jest.fn().mockRejectedValue(new Error('database unavailable')) } as never,
        { open: jest.fn() }, {} as never, new TelegramAccountRuntimeNotifier(), {} as never,
      );
      await expect(manager.onApplicationBootstrap()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('"accounts":-1');
      await manager.onApplicationShutdown();
    } finally {
      if (previous === undefined) delete process.env.CRM_RUNTIME_ENABLED; else process.env.CRM_RUNTIME_ENABLED = previous;
    }
  });

  it('does not start CRM runtime in an explicitly disabled compatibility host', async () => {
    const previous = process.env.CRM_RUNTIME_ENABLED;
    process.env.CRM_RUNTIME_ENABLED = 'false';
    try {
      const sessions = { startupAccounts: jest.fn().mockResolvedValue([]) };
      const lease = { acquire: jest.fn(), release: jest.fn() };
      const manager = new TelegramCrmRuntimeManager(
        {} as never,
        sessions as never,
        {} as never,
        {} as never,
        new TelegramAccountRuntimeNotifier(),
        {} as never,
        undefined,
        undefined,
        lease as never,
      );
      await manager.onApplicationBootstrap();
      expect(sessions.startupAccounts).toHaveBeenCalledTimes(1);
      expect(lease.acquire).not.toHaveBeenCalled();
      await expect(
        manager.withAccountHandle(account.workspaceId, account.id, 'sync', () =>
          Promise.resolve(undefined),
        ),
      ).rejects.toThrow('another application instance');
      await manager.onApplicationShutdown();
    } finally {
      if (previous === undefined) delete process.env.CRM_RUNTIME_ENABLED;
      else process.env.CRM_RUNTIME_ENABLED = previous;
    }
  });

  it('does not delay HTTP bootstrap when an MTProto connection stalls', async () => {
    jest.useFakeTimers();
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      credentials: jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    };
    let signal: AbortSignal | undefined;
    const adapter = {
      open: jest.fn((_credentials, receivedSignal: AbortSignal) => {
        signal = receivedSignal;
        return new Promise<TelegramCrmMtprotoHandle>(() => undefined);
      }),
    };
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      sessions as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {} as never,
    );

    const bootstrap = manager.onApplicationBootstrap();
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(3_000);
    await bootstrap;

    expect(adapter.open).toHaveBeenCalledTimes(1);
    await manager.onApplicationShutdown();
    expect(signal?.aborted).toBe(true);
  });

  it('serializes a gap through the bounded queue and requests recovery after the batch', async () => {
    jest.useFakeTimers();
    let onUpdate: ((update: TelegramCrmMtprotoUpdate) => void) | undefined;
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      credentials: jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    };
    const handle = {
      onUpdate: jest.fn<
        ReturnType<TelegramCrmMtprotoHandle['onUpdate']>,
        Parameters<TelegramCrmMtprotoHandle['onUpdate']>
      >((handler) => {
        onUpdate = handler;
        return jest.fn();
      }),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const recovery = {
      recover: jest.fn().mockResolvedValue({
        outcome: 'SUCCESS',
        checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
      }),
    };
    const batchStore = {
      applyUpdates: jest.fn().mockResolvedValue({ needsRecovery: true }),
    };
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      sessions as never,
      { open: jest.fn().mockResolvedValue(handle) },
      batchStore as never,
      new TelegramAccountRuntimeNotifier(),
      recovery as never,
    );

    await manager.onApplicationBootstrap();
    onUpdate?.({ type: 'sync.gap', reason: 'UPDATES_TOO_LONG' });
    await jest.advanceTimersByTimeAsync(50);

    expect(batchStore.applyUpdates).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        accountId: 'account-1',
        updates: [{ type: 'sync.gap', reason: 'UPDATES_TOO_LONG' }],
      }),
    );
    expect(recovery.recover).toHaveBeenCalledTimes(2);
    await manager.onApplicationShutdown();
  });

  const queueHarness = () => {
    let onUpdate: ((update: TelegramCrmMtprotoUpdate) => void) | undefined;
    const handle = {
      onUpdate: jest.fn(
        (handler: (update: TelegramCrmMtprotoUpdate) => void) => {
          onUpdate = handler;
          return jest.fn();
        },
      ),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const batchStore = {
      applyUpdates: jest.fn().mockResolvedValue({ needsRecovery: false }),
    };
    const recovery = {
      recover: jest.fn().mockResolvedValue({
        outcome: 'SUCCESS',
        checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
      }),
      setMarker: jest.fn().mockResolvedValue(undefined),
    };
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      {
        startupAccounts: jest.fn().mockResolvedValue([account]),
        credentials: jest
          .fn()
          .mockReturnValue({ apiId: '1', apiHash: 'hash', session: 'session' }),
      } as never,
      { open: jest.fn().mockResolvedValue(handle) },
      batchStore as never,
      new TelegramAccountRuntimeNotifier(),
      recovery as never,
    );
    return {
      manager,
      handle,
      batchStore,
      recovery,
      push: (u: TelegramCrmMtprotoUpdate) => onUpdate?.(u),
    };
  };
  const activity = (n: number) =>
    ({ type: 'peer.activity', n }) as unknown as TelegramCrmMtprotoUpdate;

  it('characterization: flushes queued updates in arrival order, 100 per batch', async () => {
    jest.useFakeTimers();
    const { manager, batchStore, push } = queueHarness();
    await manager.onApplicationBootstrap();
    for (let i = 0; i < 150; i += 1) push(activity(i));
    await jest.advanceTimersByTimeAsync(50);
    const batches = batchStore.applyUpdates.mock.calls.map(
      (call) => (call[0] as { updates: unknown[] }).updates,
    );
    expect(batches.map((b) => b.length)).toEqual([100, 50]);
    expect(batches.flat()).toEqual(
      Array.from({ length: 150 }, (_, i) => activity(i)),
    );
    await manager.onApplicationShutdown();
  });

  it('characterization: overflow past the account limit marks QUEUE_OVERFLOW and closes the transport', async () => {
    jest.useFakeTimers();
    const { manager, handle, batchStore, recovery, push } = queueHarness();
    batchStore.applyUpdates.mockReturnValue(new Promise(() => undefined));
    await manager.onApplicationBootstrap();
    handle.close.mockClear();
    // A stuck batch write keeps the queue from draining to the account limit (256).
    for (let i = 0; i < 360; i += 1) push(activity(i));
    await jest.advanceTimersByTimeAsync(0);
    expect(recovery.setMarker).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'account-1' }),
      'QUEUE_OVERFLOW',
    );
    expect(handle.close).toHaveBeenCalled();
    await manager.onApplicationShutdown();
  });

  it('characterization: a failed batch is restored at the queue head and global budget is released on shutdown', async () => {
    jest.useFakeTimers();
    const { manager, batchStore, push } = queueHarness();
    batchStore.applyUpdates.mockRejectedValueOnce(new Error('db down'));
    await manager.onApplicationBootstrap();
    for (let i = 0; i < 3; i += 1) push(activity(i));
    await jest.advanceTimersByTimeAsync(50);
    const first = batchStore.applyUpdates.mock.calls[0][0] as {
      updates: unknown[];
    };
    expect(first.updates).toEqual([activity(0), activity(1), activity(2)]);
    const internal = manager as unknown as {
      accounts: Map<string, { queue: { length: number } }>;
    };
    expect(internal.accounts.get('account-1')?.queue.length).toBe(3);
    await manager.onApplicationShutdown();
    expect(internal.accounts.size).toBe(0);
  });

  it('marks a revoked session as error, closes it, and records a failure marker', async () => {
    let onError: ((error: Error) => void) | undefined;
    const revoked = { ...account, status: 'error' };
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      find: jest.fn().mockResolvedValue(revoked),
      isLiveEligible: jest.fn().mockReturnValue(false),
      credentials: jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    };
    const handle = {
      onUpdate: jest.fn<
        ReturnType<TelegramCrmMtprotoHandle['onUpdate']>,
        Parameters<TelegramCrmMtprotoHandle['onUpdate']>
      >((_handler, errorHandler) => {
        onError = errorHandler;
        return jest.fn();
      }),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const prisma = {
      telegramUserAccountIntegration: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(
        (operation: (tx: Record<string, never>) => unknown) => operation({}),
      ),
    };
    const recovery = {
      recover: jest.fn().mockResolvedValue({
        outcome: 'SUCCESS',
        checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
      }),
      writeFailure: jest.fn().mockResolvedValue(undefined),
    };
    const notifications = {
      upsertMany: jest.fn().mockResolvedValue([{ id: 'notification-1' }]),
    };
    const publisher = { publish: jest.fn().mockResolvedValue(undefined) };
    const manager = new TelegramCrmRuntimeManager(
      prisma as never,
      sessions as never,
      { open: jest.fn().mockResolvedValue(handle) },
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      recovery as never,
      notifications as never,
      publisher as never,
    );

    await manager.onApplicationBootstrap();
    onError?.(new Error('AUTH_KEY_UNREGISTERED'));
    await new Promise((resolve) => setImmediate(resolve));

    const revokedUpdate = callArgument(
      prisma.telegramUserAccountIntegration.updateMany,
    );
    expect(revokedUpdate).toMatchObject({
      where: {
        id: 'account-1',
        workspaceId: 'workspace-1',
        status: 'connected',
      },
      data: {
        status: 'error',
        lastErrorMessage:
          'Telegram session was revoked (AUTH_KEY_UNREGISTERED)',
      },
    });
    expect(handle.close).toHaveBeenCalledTimes(1);
    expect(recovery.writeFailure).toHaveBeenCalledWith(
      account,
      'AUTH_KEY_UNREGISTERED',
      expect.any(Error),
    );
    expect(notifications.upsertMany).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({
        recipientMemberId: 'member-1',
        type: 'TELEGRAM_ACCOUNT_REAUTH_REQUIRED',
        sourceKey: 'telegram-account:account-1:reauth-required',
      }),
    ]);
    expect(publisher.publish).toHaveBeenCalledWith(['notification-1']);
    await manager.onApplicationShutdown();
  });

  it('retries a transient connect failure with capped jitter instead of polling', async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      credentials: jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    };
    const handle = {
      onUpdate: jest.fn().mockReturnValue(jest.fn()),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const adapter = {
      open: jest
        .fn()
        .mockRejectedValueOnce(new Error('temporary network error'))
        .mockResolvedValue(handle),
    };
    const recovery = {
      recover: jest.fn().mockResolvedValue({
        outcome: 'SUCCESS',
        checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
      }),
    };
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      sessions as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      recovery as never,
    );

    await manager.onApplicationBootstrap();
    expect(adapter.open).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(999);
    expect(adapter.open).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(adapter.open).toHaveBeenCalledTimes(2);
    expect(recovery.recover).toHaveBeenCalledTimes(1);
    await manager.onApplicationShutdown();
  });

  it('automatically reimports a truncated difference before resuming recovery', async () => {
    let push: ((update: TelegramCrmMtprotoUpdate) => void) | undefined;
    let canYield: (() => boolean) | undefined;
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const handle = {
      onUpdate: jest.fn((onUpdate, _onError, isIdle) => {
        push = onUpdate;
        canYield = isIdle;
        return jest.fn();
      }),
      close: jest.fn(),
    };
    const recovery = {
      recover: jest
        .fn()
        .mockResolvedValueOnce({ outcome: 'REIMPORT' })
        .mockResolvedValue({
          outcome: 'SUCCESS',
          checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
        }),
      setMarker: jest.fn(),
    };
    const reimport = { runAutomatic: jest.fn().mockReturnValue(pending) };
    const manager = new TelegramCrmRuntimeManager(
      {} as never,
      {
        startupAccounts: jest.fn().mockResolvedValue([account]),
        credentials: jest.fn(),
      } as never,
      { open: jest.fn().mockResolvedValue(handle) },
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      recovery as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      reimport as never,
    );
    const startup = manager.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(reimport.runAutomatic).toHaveBeenCalledWith(
      account.workspaceId,
      account.id,
      expect.any(Function),
    );
    expect(canYield?.()).toBe(true);
    for (let i = 0; i < 300; i++)
      push?.({
        type: 'peer.metadata',
        telegramUserId: String(i),
        username: 'test',
      });
    await new Promise((resolve) => setImmediate(resolve));
    expect(handle.close).not.toHaveBeenCalled();
    expect(recovery.setMarker).not.toHaveBeenCalled();
    finish();
    await startup;
    await new Promise((resolve) => setImmediate(resolve));
    expect(recovery.recover).toHaveBeenCalledTimes(2);
    await manager.onApplicationShutdown();
  });

  it('recovers automatically after more than eight transient failures', async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const handle = {
      onUpdate: jest.fn().mockReturnValue(jest.fn()),
      close: jest.fn(),
    };
    const adapter = { open: jest.fn() };
    for (let i = 0; i < 9; i++)
      adapter.open.mockRejectedValueOnce(new Error('temporary'));
    adapter.open.mockResolvedValue(handle);
    const recovery = {
      recover: jest
        .fn()
        .mockResolvedValue({
          outcome: 'SUCCESS',
          checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
        }),
      writeFailure: jest.fn(),
    };
    const manager = new TelegramCrmRuntimeManager(
      {} as never,
      {
        startupAccounts: jest.fn().mockResolvedValue([account]),
        credentials: jest.fn(),
      } as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      recovery as never,
    );
    await manager.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(1_000_000);
    expect(adapter.open).toHaveBeenCalledTimes(10);
    expect(recovery.recover).toHaveBeenCalledTimes(1);
    await manager.onApplicationShutdown();
  });

  it('uses an isolated handle for manual sync while the live runtime is backing off', async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      requireForSync: jest.fn().mockResolvedValue({
        credentials: { apiId: '1', apiHash: 'hash', session: 'session' },
      }),
      credentials: jest.fn().mockReturnValue({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    };
    const isolatedHandle = {
      close: jest.fn().mockResolvedValue(undefined),
    };
    const adapter = {
      open: jest
        .fn()
        .mockRejectedValueOnce(new Error('temporary live connection failure'))
        .mockResolvedValueOnce(isolatedHandle),
    };
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      sessions as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      {} as never,
    );

    await manager.onApplicationBootstrap();
    await expect(
      manager.withAccountHandle(
        account.workspaceId,
        account.id,
        'sync',
        (handle) => {
          expect(handle).toBe(isolatedHandle);
          return Promise.resolve('synchronized');
        },
      ),
    ).resolves.toBe('synchronized');

    expect(isolatedHandle.close).toHaveBeenCalledTimes(1);
    expect(adapter.open).toHaveBeenCalledTimes(2);
    await manager.onApplicationShutdown();
  });
});

it('serializes only folder-sync while ordinary history/read proceeds without send permission', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sessions = {
    requireForSync: jest.fn().mockResolvedValue({ credentials: {} }),
    requireForSend: jest.fn(),
  };
  const handle = { close: jest.fn() };
  const folderRefresh = {
    needsRetry: jest.fn().mockReturnValue(false),
    withAccountScan: jest.fn(async (_accountId, operation) => {
      await gate;
      return operation();
    }),
  };
  const manager = new TelegramCrmRuntimeManager(
    {} as never,
    sessions as never,
    {} as never,
    {} as never,
    new TelegramAccountRuntimeNotifier(),
    {} as never,
    undefined,
    undefined,
    undefined,
    undefined,
    folderRefresh as never,
  );
  (manager as unknown as { accounts: Map<string, unknown> }).accounts.set(
    account.id,
    { account, handle },
  );
  const initial = manager.withAccountHandle(
    account.workspaceId,
    account.id,
    'folder-sync',
    async () => 'initial',
  );
  expect(
    await manager.withAccountHandle(
      account.workspaceId,
      account.id,
      'sync',
      async () => 'history',
    ),
  ).toBe('history');
  expect(sessions.requireForSend).not.toHaveBeenCalled();
  release();
  expect(await initial).toBe('initial');
  expect(folderRefresh.withAccountScan).toHaveBeenCalledTimes(1);
});

it('waits an old generation marker write before checking durable pending state or advancing recovery', async () => {
  let finishWrite!: () => void;
  const fence = new Promise<void>((resolve) => {
    finishWrite = resolve;
  });
  const sessions = {
    startupAccounts: jest.fn().mockResolvedValue([account]),
    credentials: jest.fn().mockReturnValue({}),
  };
  const handle = {
    onUpdate: jest.fn().mockReturnValue(jest.fn()),
    close: jest.fn().mockResolvedValue(undefined),
  };
  const recovery = {
    recover: jest.fn().mockResolvedValue({
      outcome: 'SUCCESS',
      checkpoint: { pts: 1, qts: 0, date: 1, seq: 1 },
    }),
  };
  const folderRefresh = {
    resumePending: jest.fn().mockResolvedValue(undefined),
    needsRetry: jest.fn().mockReturnValue(false),
  };
  const manager = new TelegramCrmRuntimeManager(
    { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
    sessions as never,
    { open: jest.fn().mockResolvedValue(handle) } as never,
    {} as never,
    new TelegramAccountRuntimeNotifier(),
    recovery as never,
    undefined,
    undefined,
    undefined,
    undefined,
    folderRefresh as never,
  );
  (
    manager as unknown as { folderFences: Map<string, Promise<void>> }
  ).folderFences.set(account.id, fence);
  const startup = manager.onApplicationBootstrap();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(recovery.recover).not.toHaveBeenCalled();
  expect(folderRefresh.resumePending).not.toHaveBeenCalled();
  finishWrite();
  await startup;
  expect(folderRefresh.resumePending).toHaveBeenCalledTimes(1);
  expect(recovery.recover).toHaveBeenCalledTimes(1);
  await manager.onApplicationShutdown();
});

it('abandons targeted scope when the originating handle disappears after its durable marker commits', async () => {
  let commit!: (value: { targeted: boolean; version: number }) => void;
  const folderRefresh = {
    markDirty: jest.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          commit = resolve;
        }),
    ),
    abandonTargeted: jest.fn(),
    request: jest.fn(),
  };
  const manager = new TelegramCrmRuntimeManager(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    new TelegramAccountRuntimeNotifier(),
    {} as never,
    undefined,
    undefined,
    undefined,
    undefined,
    folderRefresh as never,
  );
  const managed = {
    account,
    handle: {},
    generation: 1,
    abort: new AbortController(),
    lastPts: 1,
  };
  const internal = manager as unknown as {
    accounts: Map<string, unknown>;
    enqueue: (managed: unknown, update: TelegramCrmMtprotoUpdate) => void;
  };
  internal.accounts.set(account.id, managed);
  internal.enqueue(managed, {
    type: 'folders.changed',
    telegramUserIds: ['42'],
  });
  await Promise.resolve();
  await Promise.resolve();
  managed.generation += 1;
  commit({ targeted: true, version: 1 });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(folderRefresh.abandonTargeted).toHaveBeenCalledWith(account.id);
  expect(folderRefresh.request).not.toHaveBeenCalled();
});
