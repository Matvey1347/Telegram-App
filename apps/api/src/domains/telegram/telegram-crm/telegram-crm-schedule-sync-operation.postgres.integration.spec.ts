import { randomUUID } from 'node:crypto';
import { TelegramExpectedIdentityMismatch } from '@api/telegram/shared/mtproto/telegram-mtproto-expected-identity';
import { applyCrmTelegramScheduleUpdate } from './telegram-crm-telegram-schedule';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { TelegramCrmScheduleSyncOperations } from './telegram-crm-schedule-sync-operation.service';
import { TelegramCrmScheduleSyncWorker } from './telegram-crm-schedule-sync-operation.worker';
import { withCrmAccountHandle } from './telegram-crm-runtime-operations';
import { crmRuntimeSessionKey } from './telegram-crm-runtime.policy';

const url = process.env.CRM_SCHEDULE_SYNC_TEST_DATABASE_URL;
(url ? describe : describe.skip)(
  'CRM scheduled queue durable operation in PostgreSQL',
  () => {
    let db: PrismaClient, second: PrismaClient;
    let workspaceId: string, actor: string, peer: string, accountId: string;
    let service: TelegramCrmScheduleSyncOperations;
    const getScheduledMessageIds = jest.fn<
      Promise<number[]>,
      [{ telegramUserId: string; telegramAccessHash: string }]
    >();
    const resolvePrivatePeer = jest.fn((peer: { telegramUserId: string }) =>
      Promise.resolve({
        telegramUserId: peer.telegramUserId,
        telegramAccessHash: 'fixture',
      }),
    );
    const handles = jest.fn();
    const auth = (client: PrismaClient) =>
      new WorkspaceAuthorizationService(
        client as never,
        new RequestContextService(),
        { headers: { 'x-workspace-id': workspaceId } } as never,
      );
    const makeWorker = (client: PrismaClient) =>
      new TelegramCrmScheduleSyncWorker(
        client as never,
        {
          registerRequestByContextId: jest.fn(),
          resolve: () => Promise.resolve(auth(client)),
        } as never,
        {
          withAccountHandle: async (
            w: string,
            id: string,
            kind: string,
            run: (handle: unknown) => Promise<unknown>,
            binding: string,
          ) => {
            expect(w).toBe(workspaceId);
            expect(id).toBe(accountId);
            expect(kind).toBe('sync');
            const account =
              await client.telegramUserAccountIntegration.findUniqueOrThrow({
                where: { id },
              });
            expect(binding).toBe(crmRuntimeSessionKey(account));
            handles();
            return run({ getScheduledMessageIds, resolvePrivatePeer });
          },
        } as never,
        { invalidateContactReadCache: jest.fn() } as never,
        { emit: jest.fn() } as never,
      );
    beforeAll(() => {
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url!).hostname))
        throw new Error('Local database required');
      db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url! }),
      });
      second = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url! }),
      });
    });
    beforeEach(async () => {
      workspaceId = randomUUID();
      actor = randomUUID();
      peer = randomUUID();
      accountId = randomUUID();
      await db.workspace.create({
        data: { id: workspaceId, name: 'Synthetic CRM schedule sync' },
      });
      for (const id of [actor, peer]) {
        await db.user.create({
          data: {
            id,
            email: id + '@example.invalid',
            name: 'Synthetic operator',
            passwordHash: 'unusable',
          },
        });
        await db.workspaceMember.create({
          data: { workspaceId, userId: id, role: 'owner' },
        });
      }
      await db.telegramUserAccountIntegration.create({
        data: {
          id: accountId,
          workspaceId,
          label: 'Fixture CRM account',
          apiId: '1',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
          status: 'connected',
          isActive: true,
          crmSyncEnabled: true,
          telegramUserId: '42',
          sessionEncrypted: 'fixture',
          sessionIv: 'fixture',
          sessionAuthTag: 'fixture',
        },
      });
      service = new TelegramCrmScheduleSyncOperations(db as never, auth(db), {
        canRun: () => true,
        wake: jest.fn(),
      } as never);
      handles.mockReset();
      getScheduledMessageIds.mockReset();
      resolvePrivatePeer.mockClear();
    });
    afterEach(async () => {
      await db.workspace.deleteMany({ where: { id: workspaceId } });
      await db.user.deleteMany({ where: { id: { in: [actor, peer] } } });
    });
    afterAll(async () => {
      await Promise.all([db?.$disconnect(), second?.$disconnect()]);
    });
    const command = () => ({
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      accountIds: [accountId],
    });
    async function conversations(count = 1) {
      const peers = await db.telegramCrmPeer.createManyAndReturn({
        data: Array.from({ length: count }, (_, i) => ({
          workspaceId,
          telegramUserId: String(1000 + i),
        })),
      });
      return db.telegramCrmConversation.createManyAndReturn({
        data: peers.map((p, i) => ({
          workspaceId,
          telegramCrmPeerId: p.id,
          mtprotoAccountId: accountId,
          telegramDialogId: p.telegramUserId,
          telegramAccessHash: i === 0 ? null : 'fixture',
          scheduledTelegramMessageIds: [31],
          scheduledTelegramRevision: 3,
        })),
      });
    }
    it('admits immutable actor-scoped targets and recovers the next batch after restart', async () => {
      const rows = await conversations(13);
      const input = command();
      const receipt = await service.admit(actor, input);
      expect(await service.admit(actor, input)).toEqual(receipt);
      await expect(service.admit(peer, command())).rejects.toMatchObject({
        status: 409,
      });
      await expect(service.detail(peer, receipt.id)).rejects.toMatchObject({
        status: 404,
      });
      expect(await service.list(peer)).toEqual([]);
      getScheduledMessageIds.mockResolvedValue([71, 71]);
      await makeWorker(db).processNext();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'PENDING',
        total: 13,
        checked: 12,
        updatedDialogs: 12,
      });
      await makeWorker(second).processNext();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'SUCCESS',
        checked: 13,
        scheduledDialogs: 13,
        updatedDialogs: 13,
      });
      expect(getScheduledMessageIds).toHaveBeenCalledTimes(13);
      expect(handles).toHaveBeenCalledTimes(2);
      expect(resolvePrivatePeer).toHaveBeenCalledTimes(1);
      expect(
        await db.telegramCrmConversation.count({
          where: {
            workspaceId,
            id: { in: rows.map((row) => row.id) },
            scheduledTelegramMessageIds: { equals: [71] },
            scheduledTelegramRevision: 4,
          },
        }),
      ).toBe(13);
      expect(await makeWorker(db).processNext()).toBe(false);
      const targetReceipt = await service.targets(actor, receipt.id, accountId);
      expect(targetReceipt.items).toHaveLength(13);
      expect(
        targetReceipt.items.every(
          (item) => item.status === 'SUCCESS' && item.scheduledCount === 1,
        ),
      ).toBe(true);
    });
    it('isolates inaccessible peers and does not rewrite an unchanged scheduled queue', async () => {
      const rows = await conversations(3);
      const receipt = await service.admit(actor, command());
      getScheduledMessageIds
        .mockRejectedValueOnce(new Error('PEER_ID_INVALID'))
        .mockResolvedValueOnce([31])
        .mockResolvedValueOnce([]);
      await makeWorker(db).processNext();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'PARTIAL',
        checked: 3,
        failed: 1,
        scheduledDialogs: 1,
        updatedDialogs: 1,
      });
      expect(
        await db.telegramCrmConversation.count({
          where: {
            id: { in: rows.map((row) => row.id) },
            scheduledTelegramRevision: 3,
          },
        }),
      ).toBe(2);
      expect(
        await db.telegramCrmConversation.count({
          where: {
            id: { in: rows.map((row) => row.id) },
            scheduledTelegramRevision: 4,
            scheduledTelegramMessageIds: { isEmpty: true },
          },
        }),
      ).toBe(1);
    });
    it('refuses an old live runtime handle even when the requested account still exists', async () => {
      const account = await db.telegramUserAccountIntegration.findUniqueOrThrow(
        { where: { id: accountId } },
      );
      const action = jest.fn();
      const adapter = { open: jest.fn() };
      const input = {
        workspaceId,
        accountId,
        purpose: 'sync' as const,
        blocked: false,
        sessions: {
          requireForSync: () =>
            Promise.resolve({ row: account, credentials: {} }),
        } as never,
        adapter: adapter as never,
        getManaged: () =>
          ({
            account: { ...account, sessionEncrypted: 'old-fixture' },
            handle: {},
          }) as never,
        operation: action,
      };
      await expect(
        withCrmAccountHandle({ ...input, expectedAccountBinding: 'wrong' }),
      ).rejects.toThrow('CRM_SYNC_ACCOUNT_CHANGED');
      await expect(
        withCrmAccountHandle({
          ...input,
          expectedAccountBinding: crmRuntimeSessionKey(account),
        }),
      ).rejects.toThrow('CRM_SYNC_RUNTIME_SESSION_CHANGED');
      expect(action).not.toHaveBeenCalled();
      expect(adapter.open).not.toHaveBeenCalled();
    });
    it('requires an authenticated sender on a live managed handle and cannot open a fallback', async () => {
      const account = await db.telegramUserAccountIntegration.findUniqueOrThrow(
        { where: { id: accountId } },
      );
      const action = jest.fn();
      const assertExpectedSender = jest
        .fn()
        .mockRejectedValue(new TelegramExpectedIdentityMismatch());
      const adapter = { open: jest.fn() };
      const options = {
        workspaceId,
        accountId,
        purpose: 'sync' as const,
        blocked: false,
        sessions: {
          requireForSync: () =>
            Promise.resolve({ row: account, credentials: {} }),
        } as never,
        adapter: adapter as never,
        operation: action,
        expectedAccountBinding: crmRuntimeSessionKey(account),
      };
      await expect(
        withCrmAccountHandle({
          ...options,
          getManaged: () =>
            ({ account, handle: { assertExpectedSender } }) as never,
        }),
      ).rejects.toThrow('CRM_SYNC_SENDER_UNVERIFIED');
      expect(assertExpectedSender).toHaveBeenCalledWith('42');
      await expect(
        withCrmAccountHandle({ ...options, getManaged: () => undefined }),
      ).rejects.toThrow('CRM_SYNC_RUNTIME_HANDLE_UNAVAILABLE');
      expect(adapter.open).not.toHaveBeenCalled();
      expect(action).not.toHaveBeenCalled();
    });
    it.each(['removed', 'added'] as const)(
      'fences stale remote observation after a no-op live schedule %s',
      async (kind) => {
        const [row] = await conversations();
        const receipt = await service.admit(actor, command());
        getScheduledMessageIds.mockImplementationOnce(async () => {
          const changed = await second.$transaction((tx) =>
            applyCrmTelegramScheduleUpdate(
              tx,
              { workspaceId, accountId },
              { id: row.id, contactId: null },
              kind === 'removed'
                ? {
                    type: 'schedule.removed',
                    telegramUserId: row.telegramDialogId,
                    scheduledIds: [71],
                    sentIds: [],
                  }
                : {
                    type: 'schedule.added',
                    telegramUserId: row.telegramDialogId,
                    scheduledId: 31,
                  },
            ),
          );
          expect(changed).toBe(0);
          return kind === 'removed' ? [31, 71] : [];
        });
        await makeWorker(db).processNext();
        expect(await service.detail(actor, receipt.id)).toMatchObject({
          status: 'FAILED',
          stale: 1,
          updatedDialogs: 0,
        });
        expect(
          await db.telegramCrmConversation.findUniqueOrThrow({
            where: { id: row.id },
          }),
        ).toMatchObject({
          scheduledTelegramMessageIds: [31],
          scheduledTelegramRevision: 4,
        });
      },
    );
    it('preserves newer live Telegram schedule evidence after the old remote read returns', async () => {
      const [row] = await conversations();
      const receipt = await service.admit(actor, command());
      getScheduledMessageIds.mockImplementationOnce(async () => {
        await second.telegramCrmConversation.update({
          where: { id: row.id },
          data: {
            scheduledTelegramMessageIds: [99],
            scheduledTelegramRevision: { increment: 1 },
          },
        });
        return [71];
      });
      await makeWorker(db).processNext();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'FAILED',
        stale: 1,
        updatedDialogs: 0,
      });
      expect(
        await db.telegramCrmConversation.findUniqueOrThrow({
          where: { id: row.id },
        }),
      ).toMatchObject({
        scheduledTelegramMessageIds: [99],
        scheduledTelegramRevision: 4,
      });
    });
    it('keeps completed items and respects FloodWait before continuing pending targets', async () => {
      await conversations(3);
      const receipt = await service.admit(actor, command());
      getScheduledMessageIds
        .mockResolvedValueOnce([71])
        .mockRejectedValueOnce(new Error('FLOOD_WAIT_60'))
        .mockResolvedValue([]);
      await makeWorker(db).processNext();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'PENDING',
        checked: 1,
        updatedDialogs: 1,
      });
      const account = await db.telegramUserAccountIntegration.findUniqueOrThrow(
        { where: { id: accountId } },
      );
      expect(account.manualSyncRetryAfter!.getTime()).toBeGreaterThan(
        Date.now() + 50000,
      );
      expect(await makeWorker(second).processNext()).toBe(false);
      await db.telegramUserAccountIntegration.update({
        where: { id: accountId },
        data: { manualSyncRetryAfter: null },
      });
      await db.telegramCrmScheduleSyncAccount.updateMany({
        where: { operationId: receipt.id },
        data: { dueAt: new Date(0) },
      });
      await makeWorker(second).processNext();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'SUCCESS',
        checked: 3,
        scheduledDialogs: 1,
        updatedDialogs: 3,
      });
      expect(getScheduledMessageIds).toHaveBeenCalledTimes(4);
    });
    it.each(['cancel', 'revoke'] as const)(
      'fences late observations after %s during remote read',
      async (mode) => {
        const [row] = await conversations();
        const receipt = await service.admit(actor, command());
        let entered!: () => void, release!: () => void;
        const ready = new Promise<void>((resolve) => (entered = resolve)),
          hold = new Promise<void>((resolve) => (release = resolve));
        getScheduledMessageIds.mockImplementationOnce(async () => {
          entered();
          await hold;
          return [71];
        });
        const running = makeWorker(db).processNext();
        await ready;
        if (mode === 'cancel')
          expect(await service.cancel(actor, receipt.id)).toMatchObject({
            status: 'CANCELLED',
          });
        else
          await second.workspaceMember.deleteMany({
            where: { workspaceId, userId: actor },
          });
        release();
        await running;
        expect(
          await db.telegramCrmConversation.findUniqueOrThrow({
            where: { id: row.id },
          }),
        ).toMatchObject({
          scheduledTelegramMessageIds: [31],
          scheduledTelegramRevision: 3,
        });
        const account =
          await db.telegramCrmScheduleSyncAccount.findFirstOrThrow({
            where: { operationId: receipt.id },
          });
        expect(account.status).toBe(mode === 'cancel' ? 'CANCELLED' : 'FAILED');
      },
    );
    it('rejects changed sender binding before any remote observation', async () => {
      await conversations();
      const receipt = await service.admit(actor, command());
      await db.telegramUserAccountIntegration.update({
        where: { id: accountId },
        data: { sessionEncrypted: 'new-fixture' },
      });
      await makeWorker(db).processNext();
      expect(getScheduledMessageIds).not.toHaveBeenCalled();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'FAILED',
        failed: 1,
      });
    });
  },
);
