import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { TelegramUnifiedImportManifest } from '@telegram-system/shared';
import { TelegramDraftImportOperationsService } from './telegram-draft-import-operations.service';
import { unifiedImportHash } from './telegram-unified-import.service';

const now = new Date('2026-12-06T10:00:00Z');
const scope = {
  actorUserId: 'actor',
  channelId: 'channel',
  workspaceId: 'workspace',
};

function fixture() {
  const manifest: TelegramUnifiedImportManifest = {
    version: 1,
    posts: [{ ref: 'draft-1', action: 'CREATE', title: 'Draft title' }],
  };
  const admission = {
    clientCommandId: `${now.getTime()}:2c3ca8bf-6e91-4488-a574-a6b90cc7db33`,
    manifestHash: unifiedImportHash(manifest),
    manifest,
  };
  const pending = {
    id: 'operation',
    manifestHash: admission.manifestHash,
    status: 'PENDING',
    total: 1,
    cursor: 0,
    items: [],
    createdAt: now,
    updatedAt: now,
  };
  const events: string[] = [];
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn().mockResolvedValue([{ now }]),
    telegramDraftImportOperation: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(() => {
        events.push('insert');
        return Promise.resolve(pending);
      }),
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn(
      async (work: (client: typeof tx) => Promise<unknown>) => {
        const result = await work(tx);
        events.push('commit');
        return result;
      },
    ),
  };
  const unifiedImport = {
    resolveActiveChannelWorkspaceId: jest
      .fn()
      .mockResolvedValue(scope.workspaceId),
    preview: jest
      .fn()
      .mockResolvedValue({ manifestHash: admission.manifestHash, valid: true }),
  };
  const worker = { wake: jest.fn(() => events.push('wake')) };
  const service = new TelegramDraftImportOperationsService(
    prisma as never,
    unifiedImport as never,
    worker as never,
  );
  return {
    admission,
    events,
    pending,
    prisma,
    service,
    tx,
    unifiedImport,
    worker,
  };
}

describe('TelegramDraftImportOperationsService', () => {
  it('scopes the operation and only wakes the worker after durable admission', async () => {
    const { service, admission, events, tx } = fixture();
    const result = await service.admit(
      scope.actorUserId,
      scope.channelId,
      admission,
    );

    expect(result).toEqual({
      id: 'operation',
      manifestHash: admission.manifestHash,
      status: 'PENDING',
      total: 1,
      completed: 0,
      items: [],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    expect(tx.telegramDraftImportOperation.create.mock.calls).toHaveLength(1);
    expect(events).toEqual(['insert', 'commit', 'wake']);
  });

  it('replays a retained terminal operation without preview or a new queue slot', async () => {
    const { service, admission, pending, tx, unifiedImport, worker } =
      fixture();
    tx.telegramDraftImportOperation.findUnique.mockResolvedValue({
      ...pending,
      status: 'SUCCESS',
      cursor: 1,
      items: [{ ref: 'draft-1', status: 'CREATED', postId: 'post' }],
    });

    await expect(
      service.admit(scope.actorUserId, scope.channelId, admission),
    ).resolves.toMatchObject({
      id: 'operation',
      status: 'SUCCESS',
      completed: 1,
    });
    expect(unifiedImport.preview).not.toHaveBeenCalled();
    expect(tx.telegramDraftImportOperation.count).not.toHaveBeenCalled();
    expect(worker.wake).not.toHaveBeenCalled();
  });

  it('wakes persisted work if acknowledgment of the database commit was lost', async () => {
    const { service, admission, events, prisma, tx } = fixture();
    prisma.$transaction.mockImplementationOnce(async (work) => {
      await work(tx);
      events.push('commit');
      throw new Error('transaction result unavailable');
    });

    await expect(
      service.admit(scope.actorUserId, scope.channelId, admission),
    ).rejects.toThrow('transaction result unavailable');
    expect(events).toEqual(['insert', 'commit', 'wake']);
  });

  it('rejects a stale preview and a reused key with a different manifest', async () => {
    const { service, admission, pending, tx } = fixture();
    await expect(
      service.admit(scope.actorUserId, scope.channelId, {
        ...admission,
        manifestHash: 'invalid',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    tx.telegramDraftImportOperation.findUnique.mockResolvedValue(pending);
    const changed = {
      ...admission.manifest,
      posts: [{ ref: 'other', action: 'CREATE' as const }],
    };
    await expect(
      service.admit(scope.actorUserId, scope.channelId, {
        ...admission,
        manifest: changed,
        manifestHash: unifiedImportHash(changed),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.telegramDraftImportOperation.create).not.toHaveBeenCalled();
  });

  it('rejects new draft work beyond the scope capacity and mixed manifests', async () => {
    const { service, admission, tx, worker } = fixture();
    tx.telegramDraftImportOperation.count.mockResolvedValue(20);
    await expect(
      service.admit(scope.actorUserId, scope.channelId, admission),
    ).rejects.toBeInstanceOf(ConflictException);
    const mixed = {
      ...admission.manifest,
      schedule: [{ postRef: 'draft-1', scheduledAt: now.toISOString() }],
    };
    await expect(
      service.admit(scope.actorUserId, scope.channelId, {
        ...admission,
        manifest: mixed,
        manifestHash: unifiedImportHash(mixed),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.telegramDraftImportOperation.create).not.toHaveBeenCalled();
    expect(worker.wake).not.toHaveBeenCalled();
  });

  it('checks actor, workspace, and channel on operation details', async () => {
    const { service, tx } = fixture();
    await expect(
      service.detail('other-actor', scope.channelId, 'operation'),
    ).rejects.toBeInstanceOf(NotFoundException);
    const calls = tx.telegramDraftImportOperation.findFirst.mock
      .calls as unknown[][];
    expect(calls[0]?.[0]).toMatchObject({
      where: { ...scope, actorUserId: 'other-actor', id: 'operation' },
    });
  });

  it('rejects a retired command while replay of an old retained receipt still works', async () => {
    const { service, admission, pending, tx } = fixture();
    const expired = {
      ...admission,
      clientCommandId: `${now.getTime() - 24 * 60 * 60_000 - 1}:2c3ca8bf-6e91-4488-a574-a6b90cc7db33`,
    };
    await expect(
      service.admit(scope.actorUserId, scope.channelId, expired),
    ).rejects.toMatchObject({
      response: { code: 'TELEGRAM_DRAFT_IMPORT_COMMAND_EXPIRED' },
    });
    expect(tx.telegramDraftImportOperation.create).not.toHaveBeenCalled();

    tx.telegramDraftImportOperation.findUnique.mockResolvedValue(pending);
    await expect(
      service.admit(scope.actorUserId, scope.channelId, expired),
    ).resolves.toMatchObject({ id: pending.id });
  });
});
