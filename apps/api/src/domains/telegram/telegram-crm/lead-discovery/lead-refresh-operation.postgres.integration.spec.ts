import { WorkspaceAuthorizationService } from '../../../workspace/workspace-authorization/workspace-authorization.service';
import { RequestContextService } from '../../../../common/request-context/request-context.service';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramLeadRefreshOperations } from './lead-refresh-operation.service';
import { TelegramLeadRefreshWorker } from './lead-refresh-operation.worker';
import { TelegramLeadTransportService } from './lead-transport.service';
import { TelegramLeadIngestService } from './lead-ingest.service';
import { TelegramLeadPolicy } from './lead-policy.service';
import {
  assertLeadRefreshClaim,
  claimLeadRefreshStage,
} from './lead-refresh-operation.store';

const url = process.env.LEAD_EXECUTOR_TEST_DATABASE_URL;
(url ? describe : describe.skip)(
  'Durable Lead refresh in isolated PostgreSQL',
  () => {
    let db: PrismaClient, peer: PrismaClient;
    let workspaceId: string, sourceId: string, accountId: string;
    let actor: string, other: string;
    let policy: TelegramLeadPolicy;
    let service: TelegramLeadRefreshOperations;
    const history = jest.fn<
      Promise<ReturnType<typeof page>>,
      [string, { beforeId?: number }]
    >();
    const makeWorker = (client: PrismaClient) => {
      const account = (id: string) =>
        client.telegramUserAccountIntegration.findUniqueOrThrow({
          where: { id },
        });
      const transport = new TelegramLeadTransportService(
        client as never,
        policy,
        {
          withLiveAccountHandle: async (
            _workspace: string,
            _account: string,
            action: (handle: unknown, account: unknown) => Promise<unknown>,
          ) => action({ leadDiscovery: { history } }, await account(_account)),
        } as never,
        new TelegramLeadIngestService(client as never, policy),
        {} as never,
        {} as never,
      );
      return new TelegramLeadRefreshWorker(
        client as never,
        {
          registerRequestByContextId: jest.fn(),
          resolve: (token: unknown) =>
            Promise.resolve(token === TelegramLeadPolicy ? policy : transport),
        } as never,
        {
          get: (key: string) =>
            key === 'INTERNAL_LEAD_DISCOVERY_ENABLED' ? 'true' : undefined,
        } as never,
      );
    };
    beforeAll(() => {
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url!).hostname))
        throw new Error('Local isolated test database required');
      db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url! }),
      });
      peer = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url! }),
      });
    });
    beforeEach(async () => {
      workspaceId = randomUUID();
      actor = randomUUID();
      other = randomUUID();
      sourceId = randomUUID();
      accountId = randomUUID();
      await db.workspace.create({
        data: { id: workspaceId, name: 'Synthetic Lead refresh' },
      });
      for (const id of [actor, other]) {
        await db.user.create({
          data: {
            id,
            email: id + '@example.invalid',
            name: 'Synthetic actor',
            passwordHash: 'unusable',
          },
        });
        await db.workspaceMember.create({
          data: { workspaceId, userId: id, role: 'owner' },
        });
      }
      const authorization = new WorkspaceAuthorizationService(
        db as never,
        new RequestContextService(),
        {
          resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
        } as never,
      );

      await db.telegramUserAccountIntegration.create({
        data: {
          id: accountId,
          workspaceId,
          label: 'Fixture',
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
      await db.telegramLeadSource.create({
        data: {
          id: sourceId,
          workspaceId,
          type: 'TELEGRAM_CHANNEL',
          accountId,
          channelId: '123456',
          normalizedKey: 'telegram:channel:123456',
          title: 'Synthetic source',
          accessType: 'SUBSCRIBED_CHANNEL',
          processingReference: 'fixture-policy',
          monitoringActorUserId: actor,
          monitoringState: 'ACTIVE',
        },
      });
      policy = {
        access: jest.fn().mockResolvedValue({ workspaceId }),
        assertProcessing: jest.fn(),
        assertControlInTransaction: (
          tx: Parameters<
            WorkspaceAuthorizationService['requireInTransaction']
          >[0],
          id: string,
          w: string,
        ) =>
          authorization.requireInTransaction(tx, id, w, [
            'adSales.crm.view',
            'adSales.leads.view',
            'adSales.leads.manage',
          ]),
        granted: jest.fn().mockReturnValue(true),
        refresh: jest.fn(),
        account: jest.fn(),
        source: jest.fn().mockImplementation((_actor: string, id: string) =>
          db.telegramLeadSource.findUniqueOrThrow({
            where: { id },
          }),
        ),
      } as unknown as TelegramLeadPolicy;
      service = new TelegramLeadRefreshOperations(db as never, policy, {
        wake: jest.fn(),
        canRun: () => true,
        allowedSources: () => undefined,
      } as never);
      history.mockReset();
    });
    afterEach(async () => {
      await db.workspace.deleteMany({ where: { id: workspaceId } });
      await db.user.deleteMany({ where: { id: { in: [actor, other] } } });
    });
    afterAll(async () => {
      await Promise.all([db?.$disconnect(), peer?.$disconnect()]);
    });
    const command = () => ({
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      sourceId,
    });
    const page = (id: number, hasMore: boolean) => ({
      items: [
        {
          messageId: id,
          text: 'Synthetic source material',
          publishedAt: new Date(Date.now() - 3600000),
        },
      ],
      hasMore,
      nextBeforeId: hasMore ? id : null,
    });
    it('admits an immutable actor receipt and resumes exactly the next page after worker restart', async () => {
      const input = command();
      const admitted = await service.admit(actor, input);
      expect(admitted).toMatchObject({
        status: 'PENDING',
        total: 1,
        stages: [{ sourceId, pages: 0 }],
      });
      expect(await service.admit(actor, input)).toEqual(admitted);
      await expect(
        service.admit(actor, { ...input, sourceId: null }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(service.admit(other, command())).rejects.toMatchObject({
        status: 409,
      });
      expect(await service.list(other)).toEqual([]);
      await expect(service.detail(other, admitted.id)).rejects.toMatchObject({
        status: 404,
      });
      history
        .mockResolvedValueOnce(page(100, true))
        .mockResolvedValueOnce(page(90, false));
      await makeWorker(db).processNext();
      expect(await service.detail(actor, admitted.id)).toMatchObject({
        status: 'PENDING',
        stages: [{ pages: 1, received: 1 }],
      });
      expect(
        await db.telegramLeadObservation.count({ where: { workspaceId } }),
      ).toBe(1);
      await makeWorker(peer).processNext();
      expect(history.mock.calls.map((call) => call[1].beforeId)).toEqual([
        undefined,
        100,
      ]);
      expect(await service.detail(actor, admitted.id)).toMatchObject({
        status: 'SUCCESS',
        updated: 1,
        stages: [{ pages: 2, received: 2 }],
      });
      expect(
        await db.telegramLeadObservation.count({ where: { workspaceId } }),
      ).toBe(2);
      expect(await makeWorker(peer).processNext()).toBe(false);
    });
    it('cannot commit a late page after cancellation', async () => {
      const admitted = await service.admit(actor, command());
      let entered!: () => void, finish!: () => void;
      const started = new Promise<void>((resolve) => (entered = resolve));
      const hold = new Promise<void>((resolve) => (finish = resolve));
      history.mockImplementationOnce(async () => {
        entered();
        await hold;
        return page(101, false);
      });
      const running = makeWorker(db).processNext();
      await started;
      await expect(service.cancel(other, admitted.id)).rejects.toMatchObject({
        status: 404,
      });
      expect(await service.cancel(actor, admitted.id)).toMatchObject({
        status: 'CANCELLED',
        cancelled: 1,
      });
      finish();
      await running;
      expect(
        await db.telegramLeadObservation.count({ where: { workspaceId } }),
      ).toBe(0);
      expect(await service.detail(actor, admitted.id)).toMatchObject({
        status: 'CANCELLED',
        stages: [{ pages: 0, received: 0 }],
      });
    });
    it('rolls back a page whose actor membership was revoked after the remote read started', async () => {
      const receipt = await service.admit(actor, command());
      let entered!: () => void, release!: () => void;
      const start = new Promise<void>((resolve) => (entered = resolve));
      const held = new Promise<void>((resolve) => (release = resolve));
      history.mockImplementationOnce(async () => {
        entered();
        await held;
        return page(100, false);
      });
      const running = makeWorker(db).processNext();
      await start;
      await peer.workspaceMember.deleteMany({
        where: { workspaceId, userId: actor },
      });
      release();
      await running;
      expect(
        await db.telegramLeadObservation.count({ where: { workspaceId } }),
      ).toBe(0);
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'FAILED',
        stages: [{ pages: 0 }],
      });
    });
    it('rejects unavailable owners and expired commands without writing a stage', async () => {
      const disabled = new TelegramLeadRefreshOperations(db as never, policy, {
        wake: jest.fn(),
        canRun: () => false,
        allowedSources: () => undefined,
      } as never);
      await expect(disabled.admit(actor, command())).rejects.toMatchObject({
        status: 409,
      });
      await expect(
        service.admit(actor, {
          ...command(),
          clientCommandId: `${Date.now() - 31 * 86400_000}:${randomUUID()}`,
        }),
      ).rejects.toMatchObject({ status: 400 });
      const restricted = new TelegramLeadRefreshOperations(
        db as never,
        policy,
        {
          wake: jest.fn(),
          canRun: () => true,
          allowedSources: () => [randomUUID()],
        } as never,
      );
      await expect(restricted.admit(actor, command())).rejects.toMatchObject({
        status: 409,
      });
      expect(
        await db.telegramLeadRefreshOperation.count({ where: { workspaceId } }),
      ).toBe(0);
    });
    it('fences an expired claim and reclaims it on a second database client', async () => {
      const admitted = await service.admit(actor, command());
      const first = await claimLeadRefreshStage(db);
      if (!first) throw new Error('Expected claim');
      await db.telegramLeadRefreshStage.update({
        where: { id: first.id },
        data: { dueAt: new Date(0) },
      });
      const second = await claimLeadRefreshStage(peer);
      if (!second) throw new Error('Expected reclaimed stage');
      expect(second.claimToken).not.toBe(first.claimToken);
      await expect(
        db.$transaction((tx) => assertLeadRefreshClaim(tx, first)),
      ).rejects.toThrow('LEAD_REFRESH_CLAIM_LOST');
      await expect(
        peer.$transaction((tx) => assertLeadRefreshClaim(tx, second)),
      ).resolves.toBeInstanceOf(Date);
      expect(await service.detail(actor, admitted.id)).toMatchObject({
        status: 'RUNNING',
      });
    });
    async function addSource(channelId: string, disabled = false) {
      return db.telegramLeadSource.create({
        data: {
          workspaceId,
          type: 'TELEGRAM_CHANNEL',
          accountId,
          channelId,
          normalizedKey: 'telegram:channel:' + channelId,
          title: 'Synthetic additional source',
          accessType: 'SUBSCRIBED_CHANNEL',
          processingReference: 'fixture-policy',
          monitoringActorUserId: actor,
          monitoringState: disabled ? 'DISABLED' : 'ACTIVE',
        },
      });
    }
    it('retains completed pages and isolates failed/skipped sources in one saved operation', async () => {
      const failed = await addSource('123457');
      await addSource('123458', true);
      const receipt = await service.admit(actor, {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        sourceId: null,
      });
      expect(receipt).toMatchObject({
        status: 'PENDING',
        total: 3,
        skipped: 1,
      });
      history.mockImplementation(
        (channel: string, options: { beforeId?: number }) => {
          if (channel === failed.channelId)
            return Promise.reject(new Error('Synthetic history unavailable'));
          return Promise.resolve(
            options.beforeId ? page(90, false) : page(100, true),
          );
        },
      );
      const worker = makeWorker(db);
      for (let index = 0; index < 5; index++) {
        await db.telegramLeadRefreshStage.updateMany({
          where: { operationId: receipt.id, status: 'PENDING' },
          data: { dueAt: new Date(0) },
        });
        await worker.processNext();
      }
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'PARTIAL',
        updated: 1,
        failed: 1,
        skipped: 1,
      });
      expect(
        await db.telegramLeadObservation.count({ where: { workspaceId } }),
      ).toBe(2);
    });
    it('persists account FloodWait and defers a subsequent source without switching accounts', async () => {
      const second = await addSource('123459');
      const receipt = await service.admit(actor, command());
      history.mockRejectedValueOnce(new Error('FLOOD_WAIT_60'));
      await makeWorker(db).processNext();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'PENDING',
        stages: [{ errorCode: 'LEAD_REFRESH_FLOOD_WAIT' }],
      });
      const account = await db.telegramUserAccountIntegration.findUniqueOrThrow(
        { where: { id: accountId } },
      );
      expect(account.manualSyncRetryAfter!.getTime()).toBeGreaterThan(
        Date.now() + 50000,
      );
      const next = await service.admit(actor, {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        sourceId: second.id,
      });
      const stage = await db.telegramLeadRefreshStage.findFirstOrThrow({
        where: { operationId: next.id },
      });
      expect(stage.dueAt).toEqual(account.manualSyncRetryAfter);
      expect(await makeWorker(peer).processNext()).toBe(false);
      expect(history).toHaveBeenCalledTimes(1);
    });
    it('keeps refresh pending when the existing CRM runtime account is temporarily disconnected', async () => {
      const receipt = await service.admit(actor, command());
      history.mockRejectedValueOnce(
        new ConflictException('LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED'),
      );
      await makeWorker(db).processNext();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'PENDING',
        stages: [{ errorCode: 'LEAD_REFRESH_ACCOUNT_NOT_CONNECTED', pages: 0 }],
      });
      const stage = await db.telegramLeadRefreshStage.findFirstOrThrow({
        where: { operationId: receipt.id },
      });
      expect(stage.attempts).toBe(0);
      expect(stage.dueAt!.getTime()).toBeGreaterThan(Date.now() + 50000);
      await db.telegramLeadRefreshStage.update({
        where: { id: stage.id },
        data: { dueAt: new Date(0) },
      });
      history.mockResolvedValueOnce(page(100, false));
      await makeWorker(peer).processNext();
      expect(await service.detail(actor, receipt.id)).toMatchObject({
        status: 'SUCCESS',
        updated: 1,
      });
    });
    it('retains active operations ahead of newer terminal history', async () => {
      const active = await service.admit(actor, command());
      await db.telegramLeadRefreshOperation.createMany({
        data: Array.from({ length: 25 }, (_, i) => ({
          workspaceId,
          actorUserId: actor,
          clientCommandId: `${Date.now()}:${randomUUID()}`,
          acceptedAt: new Date(Date.now() + i + 1000),
        })),
      });
      const results = await service.list(actor);
      expect(results).toHaveLength(20);
      expect(results[0].id).toBe(active.id);
    });
    it('refuses a changed source binding before remote read', async () => {
      const admitted = await service.admit(actor, command());
      await db.telegramLeadSource.update({
        where: { id: sourceId },
        data: { processingReference: 'changed-fixture-policy' },
      });
      await makeWorker(db).processNext();
      expect(history).not.toHaveBeenCalled();
      expect(
        await db.telegramLeadObservation.count({ where: { workspaceId } }),
      ).toBe(0);
      expect(await service.detail(actor, admitted.id)).toMatchObject({
        stages: [{ pages: 0 }],
      });
    });
  },
);
