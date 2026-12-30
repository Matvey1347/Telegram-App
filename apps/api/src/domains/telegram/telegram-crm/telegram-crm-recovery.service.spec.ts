import type { TelegramCrmMtprotoUpdate } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { TelegramCrmRecoveryService } from './telegram-crm-recovery.service';
import { readCrmBlockedChats } from './telegram-crm-blocked-chats';

jest.mock('./telegram-crm-blocked-chats', () => ({
  readCrmBlockedChats: jest.fn(),
}));
const blockedChats = jest.mocked(readCrmBlockedChats);
beforeEach(() =>
  blockedChats.mockResolvedValue({ blocked: new Set(), allowedAt: new Map() }),
);

const callArgument = (
  mock: { mock: { calls: unknown[][] } },
  index = 0,
): unknown => mock.mock.calls[index]?.[0];

const checkpoint = { pts: 10, qts: 0, date: 20, seq: 30 };
const account = { id: 'account-1', workspaceId: 'workspace-1' } as never;

describe('TelegramCrmRecoveryService', () => {
  it('releases its recovery slot when Telegram state never responds', async () => {
    jest.useFakeTimers();
    try {
      const prisma = { telegramCrmAccountSyncState: { findUnique: jest.fn().mockResolvedValue(null) } };
      const handle = {
        getState: jest.fn().mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValue(checkpoint),
        getDifference: jest.fn().mockResolvedValue({ updates: [], peers: [], checkpoint, final: true, tooLong: false }),
      };
      const batchStore = { applyUpdates: jest.fn().mockResolvedValue({ needsRecovery: false }) };
      const service = new TelegramCrmRecoveryService(prisma as never, batchStore as never);
      const result = service.recover({ account, handle: handle as never, captureQueue: () => [] });
      const rejected = expect(result).rejects.toThrow('CRM recovery state timed out');
      await jest.advanceTimersByTimeAsync(15_001);
      await rejected;
      await expect(service.recover({ account, handle: handle as never, captureQueue: () => [] }))
        .resolves.toEqual({ outcome: 'SUCCESS', checkpoint });
    } finally { jest.useRealTimers(); }
  });

  it('drains the complete captured baseline queue before checkpointing it', async () => {
    const updates = Array.from(
      { length: 256 },
      (_, index): TelegramCrmMtprotoUpdate => ({
        type: 'peer.metadata',
        telegramUserId: String(index + 1),
        username: `user_${index + 1}`,
      }),
    );
    const prisma = {
      telegramCrmAccountSyncState: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn(),
      },
      telegramCrmConversation: { findMany: jest.fn() },
    };
    const batchStore = {
      applyUpdates: jest.fn().mockResolvedValue({ needsRecovery: false }),
      importDialogs: jest.fn().mockResolvedValue({ importedConversations: 0 }),
    };
    const handle = {
      getState: jest.fn().mockResolvedValue(checkpoint),
      getDifference: jest.fn().mockResolvedValue({
        updates: [],
        peers: [],
        checkpoint,
        final: true,
        tooLong: false,
      }),
    };
    const service = new TelegramCrmRecoveryService(
      prisma as never,
      batchStore as never,
    );

    await expect(
      service.recover({
        account,
        handle: handle as never,
        captureQueue: () => updates,
      }),
    ).resolves.toEqual({ outcome: 'SUCCESS', checkpoint });

    expect(batchStore.applyUpdates).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ updates: updates.slice(0, 100) }),
    );
    const firstBatch = callArgument(batchStore.applyUpdates);
    const secondBatch = callArgument(batchStore.applyUpdates, 1);
    const finalBaselineBatch = callArgument(batchStore.applyUpdates, 2);
    expect(firstBatch).toHaveProperty('checkpoint', undefined);
    expect(secondBatch).toHaveProperty('checkpoint', undefined);
    expect(finalBaselineBatch).toMatchObject({
      updates: updates.slice(200),
      checkpoint,
    });
  });

  it('stores a large difference in order before advancing its checkpoint', async () => {
    const updates = Array.from(
      { length: 205 },
      (_, i): TelegramCrmMtprotoUpdate => ({
        type: 'peer.metadata',
        telegramUserId: String(i + 1),
        username: `user_${i + 1}`,
      }),
    );
    const prisma = {
      telegramCrmAccountSyncState: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            incrementalCheckpoint: JSON.stringify(checkpoint),
          }),
      },
      telegramCrmConversation: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const batchStore = {
      applyUpdates: jest.fn().mockResolvedValue({ needsRecovery: false }),
      importDialogs: jest.fn().mockResolvedValue({ importedConversations: 0 }),
    };
    const handle = {
      getDifference: jest
        .fn()
        .mockResolvedValue({
          updates,
          peers: [],
          checkpoint,
          final: true,
          tooLong: false,
        }),
    };
    const service = new TelegramCrmRecoveryService(
      prisma as never,
      batchStore as never,
    );
    await service.recover({
      account,
      handle: handle as never,
      captureQueue: () => [],
    });
    expect(
      batchStore.applyUpdates.mock.calls.map(([arg]) => [
        arg.updates.length,
        arg.checkpoint,
      ]),
    ).toEqual([
      [100, undefined],
      [100, undefined],
      [5, checkpoint],
    ]);
  });

  it('starts reimport from a fresh baseline when Telegram reports DifferenceTooLong', async () => {
    const prisma = {
      telegramCrmAccountSyncState: {
        findUnique: jest.fn().mockResolvedValue({
          incrementalCheckpoint: JSON.stringify(checkpoint),
        }),
        upsert: jest.fn().mockResolvedValue(undefined),
      },
    };
    const batchStore = {
      applyUpdates: jest.fn(),
      importDialogs: jest.fn().mockResolvedValue({ importedConversations: 0 }),
    };
    const handle = {
      getDifference: jest.fn().mockResolvedValue({
        updates: [],
        peers: [],
        checkpoint: { ...checkpoint, pts: 999 },
        final: false,
        tooLong: true,
      }),
      listPrivateDialogs: jest.fn().mockResolvedValue({ dialogs: [] }),
      getState: jest.fn().mockResolvedValue(checkpoint),
    };
    const service = new TelegramCrmRecoveryService(
      prisma as never,
      batchStore as never,
    );

    await expect(
      service.recover({
        account,
        handle: handle as never,
        captureQueue: () => [],
      }),
    ).resolves.toEqual({ outcome: 'REIMPORT' });

    expect(batchStore.applyUpdates).not.toHaveBeenCalled();
    expect(handle.listPrivateDialogs).not.toHaveBeenCalled();
    expect(batchStore.importDialogs).not.toHaveBeenCalled();
    const failureWrite = callArgument(
      prisma.telegramCrmAccountSyncState.upsert,
    );
    expect(failureWrite).toMatchObject({
      update: {
        status: 'FAILED',
        initialImportStatus: 'NOT_STARTED',
        initialImportCursor: null,
        incrementalCheckpoint: JSON.stringify(checkpoint),
        recoveryCheckpoint: 'DIFFERENCE_TOO_LONG:20',
        lastErrorCode: 'DIFFERENCE_TOO_LONG_REIMPORT_REQUIRED',
      },
    });
  });

  it('resumes an interrupted automatic reimport after restart', async () => {
    const prisma = {
      telegramCrmAccountSyncState: {
        findUnique: jest.fn().mockResolvedValue({
          incrementalCheckpoint: JSON.stringify(checkpoint),
          recoveryCheckpoint: 'DIFFERENCE_TOO_LONG',
        }),
      },
    };
    const handle = { getDifference: jest.fn() };
    const service = new TelegramCrmRecoveryService(
      prisma as never,
      {} as never,
    );
    await expect(
      service.recover({
        account,
        handle: handle as never,
        captureQueue: () => [],
      }),
    ).resolves.toEqual({ outcome: 'REIMPORT' });
    expect(handle.getDifference).not.toHaveBeenCalled();
  });

  it('rechecks runtime generation after waiting for the recovery semaphore', async () => {
    const prisma = {
      telegramCrmAccountSyncState: { findUnique: jest.fn() },
    };
    const service = new TelegramCrmRecoveryService(
      prisma as never,
      {} as never,
    );

    await expect(
      service.recover({
        account,
        handle: {} as never,
        captureQueue: () => [],
        isCurrent: () => false,
      }),
    ).resolves.toEqual({ outcome: 'STOPPED' });
    expect(
      prisma.telegramCrmAccountSyncState.findUnique,
    ).not.toHaveBeenCalled();
  });
});

describe('CRM difference peer recovery', () => {
  function setup(failResolution = false) {
    const known = new Set(['1000']);
    const updates: TelegramCrmMtprotoUpdate[] = Array.from(
      { length: 12 },
      (_, index) => ({
        type: 'message.new',
        message: {
          telegramMessageId: index + 1,
          telegramUserId: String(1000 + index),
          direction: 'INBOUND',
          text: 'A private incoming message',
          sentAt: new Date(),
          editedAt: null,
          contentMetadata: null,
        },
      }),
    );
    updates.push(updates[0]);
    const peer = (id: string) => ({
      telegramUserId: id,
      telegramAccessHash: `access-${id}`,
      username: null,
      firstName: 'Client',
      lastName: null,
      photoUrl: null,
    });
    const next = { ...checkpoint, pts: checkpoint.pts + updates.length };
    const state = { incrementalCheckpoint: JSON.stringify(checkpoint) };
    const prisma = {
      telegramUserAccountIntegration: {
        findFirst: jest.fn().mockResolvedValue({ assignedMember: { id: 'member-current', userId: 'user-current' } }),
      },
      workspaceMember: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramCrmAccountSyncState: {
        findUnique: jest.fn().mockResolvedValue(state),
        upsert: jest.fn(),
      },
      telegramCrmConversation: {
        findMany: jest.fn(() =>
          Promise.resolve(
            [...known].map((id) => ({ peer: { telegramUserId: id } })),
          ),
        ),
      },
    };
    const batchStore = {
      importDialogs: jest.fn(
        (input: { dialogs: Array<{ peer: { telegramUserId: string } }> }) => {
          input.dialogs.forEach((dialog) =>
            known.add(dialog.peer.telegramUserId),
          );
          return Promise.resolve({
            importedConversations: input.dialogs.length,
          });
        },
      ),
      applyUpdates: jest.fn((input: { updates: TelegramCrmMtprotoUpdate[] }) =>
        Promise.resolve({
          needsRecovery: input.updates.some(
            (update) =>
              update.type === 'message.new' &&
              !known.has(update.message.telegramUserId),
          ),
        }),
      ),
    };
    let active = 0,
      maximumActive = 0;
    const handle = {
      getDifference: jest.fn().mockResolvedValue({
        updates,
        peers: [peer('1001')],
        checkpoint: next,
        final: true,
        tooLong: false,
      }),
      resolvePrivatePeer: jest.fn(
        async ({ telegramUserId }: { telegramUserId: string }) => {
          active += 1;
          maximumActive = Math.max(active, maximumActive);
          try {
            await new Promise<void>((resolve) => setImmediate(resolve));
            if (failResolution) throw new Error('USER_ID_INVALID');
            return peer(telegramUserId);
          } finally {
            active -= 1;
          }
        },
      ),
    };
    const service = new TelegramCrmRecoveryService(
      prisma as never,
      batchStore as never,
    );
    return {
      service,
      prisma,
      batchStore,
      handle,
      next,
      state,
      maximum: () => maximumActive,
    };
  }

  it('resolves missing difference peers before applying updates, sharing supplied entities and bounding RPC concurrency', async () => {
    const h = setup();
    await expect(
      h.service.recover({
        account,
        handle: h.handle as never,
        captureQueue: () => [],
      }),
    ).resolves.toEqual({ outcome: 'SUCCESS', checkpoint: h.next });
    expect(h.handle.resolvePrivatePeer).toHaveBeenCalledTimes(10);
    expect(h.maximum()).toBe(5);
    expect(h.batchStore.applyUpdates).toHaveBeenCalledTimes(1);
    expect(h.batchStore.applyUpdates).toHaveBeenCalledWith(
      expect.objectContaining({
        checkpoint: h.next,
        updates: expect.any(Array) as unknown,
      }),
    );
    expect(h.prisma.telegramCrmConversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          mtprotoAccountId: 'account-1',
        }) as unknown,
      }),
    );
    expect(h.handle.resolvePrivatePeer).not.toHaveBeenCalledWith({
      telegramUserId: '1000',
    });
    expect(h.handle.resolvePrivatePeer).not.toHaveBeenCalledWith({
      telegramUserId: '1001',
    });
  });

  it('creates client cards for peers discovered during recovery', async () => {
    const h = setup();
    await h.service.recover({
      account: {
        id: 'account-1',
        workspaceId: 'workspace-1',
        assignedMemberId: 'member-1',
        createdByUserId: 'user-1',
      } as never,
      handle: h.handle as never,
      captureQueue: () => [],
    });
    expect(h.batchStore.importDialogs).toHaveBeenCalledTimes(2);
    for (const [input] of h.batchStore.importDialogs.mock.calls) {
      expect(input).toMatchObject({
        autoContact: { ownerMemberId: 'member-current', createdByUserId: 'user-current', onlyNewConversations: true },
      });
    }
  });

  it('checks old chats for cards once per connection and again after a failure, without failing recovery', async () => {
    const h = setup();
    const findMany = jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue([]);
    Object.assign(h.prisma, { telegramCrmPeer: { findMany } });
    const recover = async () => {
      const result = await h.service.recover({ account, handle: h.handle as never, captureQueue: () => [] });
      await new Promise((resolve) => setImmediate(resolve));
      return result;
    };
    expect(await recover()).toMatchObject({ outcome: 'SUCCESS' });
    expect(findMany).toHaveBeenCalledTimes(1);
    await recover();
    await recover();
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('uses the workspace fallback after the assigned member was removed', async () => {
    const h = setup();
    h.prisma.telegramUserAccountIntegration.findFirst.mockResolvedValue({ assignedMember: null });
    h.prisma.workspaceMember.findFirst.mockResolvedValue({ id: 'fallback', userId: 'fallback-user' });
    await h.service.recover({ account, handle: h.handle as never, captureQueue: () => [] });
    for (const [input] of h.batchStore.importDialogs.mock.calls) {
      expect(input).toMatchObject({ autoContact: { ownerMemberId: 'fallback', createdByUserId: 'fallback-user' } });
    }
  });

  it('does not look up in Telegram a chat that was removed for good', async () => {
    const h = setup();
    blockedChats.mockImplementation(async (_db, _scope, ids) => ({
      blocked: new Set(ids.slice(-3)),
      allowedAt: new Map(),
    }));
    // The store mock of this suite knows nothing about blocks; only the lookups matter here.
    await h.service
      .recover({ account, handle: h.handle as never, captureQueue: () => [] })
      .catch(() => undefined);
    expect(blockedChats).toHaveBeenCalledWith(
      h.prisma,
      { workspaceId: 'workspace-1', accountId: 'account-1' },
      expect.any(Array),
    );
    expect(h.handle.resolvePrivatePeer).toHaveBeenCalledTimes(7);
  });

  it('keeps the prior checkpoint and skips apply when missing peer resolution fails', async () => {
    const h = setup(true);
    await expect(
      h.service.recover({
        account,
        handle: h.handle as never,
        captureQueue: () => [],
      }),
    ).rejects.toThrow('USER_ID_INVALID');
    expect(h.handle.resolvePrivatePeer).toHaveBeenCalledTimes(5);
    expect(h.maximum()).toBeLessThanOrEqual(5);
    expect(h.batchStore.applyUpdates).not.toHaveBeenCalled();
    expect(h.prisma.telegramCrmAccountSyncState.upsert).not.toHaveBeenCalled();
    expect(h.state.incrementalCheckpoint).toBe(JSON.stringify(checkpoint));
  });
});

it('marks new-peer folder work before import/checkpoint and does not rewrite unchanged later slices', async () => {
  const order: string[] = [];
  const folderRefresh = {
    markDirty: jest.fn(async () => {
      order.push('dirty');
      return { targeted: true, version: 1 };
    }),
  };
  const prisma = {
    telegramUserAccountIntegration: { findFirst: jest.fn().mockResolvedValue({ assignedMember: null }) },
    workspaceMember: { findFirst: jest.fn().mockResolvedValue(null) },
    telegramCrmAccountSyncState: {
      findUnique: jest.fn().mockResolvedValue({
        incrementalCheckpoint: JSON.stringify(checkpoint),
      }),
    },
    telegramCrmConversation: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const store = {
    importDialogs: jest.fn(async () => {
      order.push('import');
      return { importedConversations: 1 };
    }),
    applyUpdates: jest.fn(async () => {
      order.push('checkpoint');
      return { needsRecovery: false };
    }),
  };
  const peer = {
    telegramUserId: '42',
    telegramAccessHash: '420',
    username: null,
    firstName: null,
    lastName: null,
    photoUrl: null,
  };
  const difference = {
    updates: [],
    peers: [],
    checkpoint,
    final: false,
    tooLong: false,
  };
  const handle = {
    getDifference: jest
      .fn()
      .mockResolvedValueOnce({ ...difference, peers: [peer] })
      .mockResolvedValueOnce(difference)
      .mockResolvedValueOnce({ ...difference, final: true }),
  };
  const callback = jest.fn();
  await new TelegramCrmRecoveryService(
    prisma as never,
    store as never,
    folderRefresh as never,
  ).recover({
    account,
    handle: handle as never,
    captureQueue: () => [],
    onNewConversations: callback,
  });
  expect(folderRefresh.markDirty).toHaveBeenCalledTimes(1);
  expect(order).toEqual([
    'dirty',
    'import',
    'checkpoint',
    'checkpoint',
    'checkpoint',
  ]);
  expect(callback).toHaveBeenCalledWith(['42'], 1);
});

it('does not advance a folder-change checkpoint when the durable marker write fails', async () => {
  const store = { applyUpdates: jest.fn() };
  const prisma = {
    telegramCrmAccountSyncState: {
      findUnique: jest.fn().mockResolvedValue({
        incrementalCheckpoint: JSON.stringify(checkpoint),
      }),
    },
  };
  const handle = {
    getDifference: jest.fn().mockResolvedValue({
      updates: [{ type: 'folders.changed' }],
      peers: [],
      checkpoint,
      final: true,
      tooLong: false,
    }),
  };
  const folderRefresh = {
    markDirty: jest.fn().mockRejectedValue(new Error('database offline')),
    abandonTargeted: jest.fn(),
  };
  await expect(
    new TelegramCrmRecoveryService(
      prisma as never,
      store as never,
      folderRefresh as never,
    ).recover({ account, handle: handle as never, captureQueue: () => [] }),
  ).rejects.toThrow('database offline');
  expect(store.applyUpdates).not.toHaveBeenCalled();
});
