import { TelegramAccountRuntimeNotifier } from '../../../common/telegram-account-runtime-notifier.service';
import type {
  TelegramCrmMtprotoHandle,
  TelegramCrmMtprotoUpdate,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import type { CrmRuntimeAccount } from './telegram-crm-account-session.service';
import { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';
import type { TelegramCrmManagedAccount } from './telegram-crm-runtime.policy';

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
      true,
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
      credentials: jest.fn().mockReturnValue({ apiId: '1', apiHash: 'hash', session: 'session' }),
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
      { recover: jest.fn().mockResolvedValue({ outcome: 'SUCCESS', checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 } }) } as never,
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

  it('cancels the startup lease retry on shutdown', async () => {
    jest.useFakeTimers();
    const lease = { acquire: jest.fn().mockResolvedValue(false), release: jest.fn() };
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

  it('does not poll or connect when the runtime lease remains owned', async () => {
    jest.useFakeTimers();
    const lease = { acquire: jest.fn().mockResolvedValue(false), release: jest.fn() };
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
    expect(lease.acquire).toHaveBeenCalledTimes(2);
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

  it.each([
    { telegramUserId: '43' },
    { sessionEncrypted: 'synthetic-rotated-session' },
  ])(
    'rejects a stale live Lead handle after persisted identity or session changes',
    async (change) => {
      const current = { ...account, ...change };
      const handle = {
        onUpdate: jest.fn().mockReturnValue(jest.fn()),
        close: jest.fn().mockResolvedValue(undefined),
        leadDiscovery: {},
      };
      const sessions = {
        startupAccounts: jest.fn().mockResolvedValue([account]),
        find: jest.fn().mockResolvedValue(current),
        isLiveEligible: jest.fn().mockReturnValue(true),
        credentials: jest.fn().mockReturnValue({
          apiId: '1',
          apiHash: 'fixture',
          session: 'fixture',
        }),
      };
      const manager = new TelegramCrmRuntimeManager(
        { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
        sessions as never,
        { open: jest.fn().mockResolvedValue(handle) },
        {} as never,
        new TelegramAccountRuntimeNotifier(),
        {
          recover: jest.fn().mockResolvedValue({
            outcome: 'SUCCESS',
            checkpoint: { pts: 1, qts: 0, date: 2, seq: 3 },
          }),
        } as never,
      );
      try {
        await manager.onApplicationBootstrap();
        const operation = jest.fn().mockResolvedValue(undefined);
        await expect(
          manager.withLiveAccountHandle(
            account.workspaceId,
            account.id,
            operation,
          ),
        ).rejects.toThrow('LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED');
        expect(operation).not.toHaveBeenCalled();
      } finally {
        await manager.onApplicationShutdown();
      }
    },
  );

  it('does not start CRM runtime in an explicitly disabled compatibility host', async () => {
    const previous = process.env.CRM_RUNTIME_ENABLED;
    process.env.CRM_RUNTIME_ENABLED = 'false';
    try {
      const sessions = { startupAccounts: jest.fn() };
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
      expect(sessions.startupAccounts).not.toHaveBeenCalled();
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
        return new Promise<TelegramCrmMtprotoHandle>((_, reject) => {
          receivedSignal.addEventListener(
            'abort',
            () => reject(new Error('connection cancelled')),
            { once: true },
          );
        });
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

it.each(['shutdown', 'lease loss'] as const)(
  'closes an opened transport waiting on markers during %s without attaching it later',
  async (reason) => {
    let markerEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      markerEntered = resolve;
    });
    let finishMarker!: () => void;
    const marker = new Promise<void>((resolve) => {
      finishMarker = resolve;
    });
    let finishClose!: () => void;
    const closing = new Promise<void>((resolve) => {
      finishClose = resolve;
    });
    let closeEntered!: () => void;
    const closeStarted = new Promise<void>((resolve) => {
      closeEntered = resolve;
    });
    let signalLost!: () => void;
    const lease = {
      acquire: jest.fn().mockResolvedValue(true),
      release: jest.fn().mockResolvedValue(undefined),
      startRenewing: jest.fn((onLost: () => void) => {
        signalLost = onLost;
      }),
    };
    const sessions = {
      startupAccounts: jest.fn().mockResolvedValue([account]),
      find: jest.fn().mockResolvedValue(account),
      isLiveEligible: jest.fn().mockReturnValue(true),
      credentials: jest.fn().mockReturnValue({}),
    };
    const handle = {
      close: jest.fn(() => {
        closeEntered();
        return closing;
      }),
      onUpdate: jest.fn().mockReturnValue(jest.fn()),
    };
    const adapter = { open: jest.fn().mockResolvedValue(handle) };
    const recovery = { recover: jest.fn() };
    const folderRefresh = {
      waitForMarkers: jest.fn(() => {
        markerEntered();
        return marker;
      }),
      resumePending: jest.fn(),
    };
    const manager = new TelegramCrmRuntimeManager(
      { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
      sessions as never,
      adapter,
      {} as never,
      new TelegramAccountRuntimeNotifier(),
      recovery as never,
      undefined,
      undefined,
      lease as never,
      undefined,
      folderRefresh as never,
    );
    const startup = manager.onApplicationBootstrap();
    await entered;
    let shutdown: Promise<void> | undefined;
    if (reason === 'shutdown') shutdown = manager.onApplicationShutdown();
    else {
      signalLost();
      await manager.wakeAccount(account.id, account.workspaceId);
      expect(lease.acquire).toHaveBeenCalledTimes(1);
      shutdown = manager.onApplicationShutdown();
    }
    await closeStarted;
    expect(handle.close).toHaveBeenCalledTimes(1);
    expect(lease.release).not.toHaveBeenCalled();
    finishClose();
    await shutdown;
    expect(lease.release).toHaveBeenCalledTimes(1);
    finishMarker();
    await startup;
    expect(adapter.open).toHaveBeenCalledTimes(1);
    expect(handle.onUpdate).not.toHaveBeenCalled();
    expect(recovery.recover).not.toHaveBeenCalled();
    expect(folderRefresh.resumePending).not.toHaveBeenCalled();
  },
);

it('waits for a transport already closing from reconciliation before releasing the runtime lease', async () => {
  let finishClose!: () => void;
  let closeEntered!: () => void;
  const entered = new Promise<void>((resolve) => {
    closeEntered = resolve;
  });
  const close = new Promise<void>((resolve) => {
    finishClose = resolve;
  });
  const lease = {
    acquire: jest.fn().mockResolvedValue(true),
    release: jest.fn().mockResolvedValue(undefined),
    startRenewing: jest.fn(),
  };
  const sessions = {
    startupAccounts: jest.fn().mockResolvedValue([account]),
    find: jest.fn().mockResolvedValue(null),
    credentials: jest.fn().mockReturnValue({}),
  };
  const handle = {
    close: jest.fn(() => {
      closeEntered();
      return close;
    }),
    onUpdate: jest.fn().mockReturnValue(jest.fn()),
  };
  const manager = new TelegramCrmRuntimeManager(
    { telegramUserAccountIntegration: { updateMany: jest.fn() } } as never,
    sessions as never,
    { open: jest.fn().mockResolvedValue(handle) },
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
  const reconcile = manager.wakeAccount(account.id, account.workspaceId);
  await entered;
  const shutdown = manager.onApplicationShutdown();
  // Yield all immediate awaits in shutdown, while close remains unresolved.
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(lease.release).not.toHaveBeenCalled();
  finishClose();
  await Promise.all([reconcile, shutdown]);
  expect(handle.close).toHaveBeenCalledTimes(1);
  expect(lease.release).toHaveBeenCalledTimes(1);
});

it('does not let a late recovery of a closed account shadow closing its replacement transport', async () => {
  let completeRecovery!: (value: { outcome: 'RETRY' }) => void;
  let recoveryEntered!: () => void;
  const entered = new Promise<void>((resolve) => {
    recoveryEntered = resolve;
  });
  const recovery = {
    recover: jest.fn(() => {
      recoveryEntered();
      return new Promise<{ outcome: 'RETRY' }>((resolve) => {
        completeRecovery = resolve;
      });
    }),
  };
  const manager = new TelegramCrmRuntimeManager(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    new TelegramAccountRuntimeNotifier(),
    recovery as never,
  );
  const oldClose = jest.fn().mockResolvedValue(undefined);
  const newClose = jest.fn().mockResolvedValue(undefined);
  const managed = (close: jest.Mock): TelegramCrmManagedAccount => ({
    account,
    generation: 1,
    abort: new AbortController(),
    queue: [],
    retryAttempt: 0,
    flushing: false,
    recovering: false,
    recoveryRequested: false,
    handle: { close } as never,
  });
  const internals = manager as unknown as {
    accounts: Map<string, TelegramCrmManagedAccount>;
    recover(value: TelegramCrmManagedAccount): Promise<void>;
    stop(id: string): Promise<void>;
  };
  const previous = managed(oldClose);
  internals.accounts.set(account.id, previous);
  const recovering = internals.recover(previous);
  await entered;
  await internals.stop(account.id);
  const replacement = managed(newClose);
  internals.accounts.set(account.id, replacement);
  completeRecovery({ outcome: 'RETRY' });
  let stopping!: Promise<void>;
  await Promise.resolve().then(() => {
    stopping = internals.stop(account.id);
  });
  await Promise.all([recovering, stopping]);
  if (previous.retryTimer) clearTimeout(previous.retryTimer);
  expect(oldClose).toHaveBeenCalledTimes(1);
  expect(newClose).toHaveBeenCalledTimes(1);
  expect(replacement.handle).toBeUndefined();
});
