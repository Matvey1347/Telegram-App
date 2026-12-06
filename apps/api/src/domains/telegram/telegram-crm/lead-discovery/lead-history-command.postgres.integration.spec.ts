import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
  type ExecutionContext,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../../../common/jwt-auth.guard';
import { TelegramLeadDiscoveryController } from './lead-discovery.controller';
import { WorkspaceAuthorizationService } from '../../../workspace/workspace-authorization/workspace-authorization.service';
import type { RequestContextService } from '../../../../common/request-context/request-context.service';
import { acquirePostgresTransactionLock } from '../../../../prisma/postgres-advisory-lock';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { LeadHistoryCommandInput } from '@telegram-system/shared';
import type { PrismaService } from '../../../../prisma/prisma.service';
import type { TelegramLeadPolicy } from './lead-policy.service';
import type { TelegramLeadHistoryWorker } from './lead-history-worker.service';
import type { TelegramLeadAnalysisExecutor } from './lead-analysis-executor.service';
import type { TelegramCrmRuntimeManager } from '../telegram-crm-runtime-manager.service';
import { TelegramLeadReconciliationService } from './lead-reconciliation.service';
import { TelegramLeadHistoryCommandService } from './lead-history-command.service';
import { HISTORY_RUNNING, HISTORY_PAUSING } from './lead-history-status';
import { TelegramLeadHistoryJobService } from './lead-history-job.service';

const url = process.env.LEAD_EXECUTOR_TEST_DATABASE_URL;
(url ? describe : describe.skip)(
  'durable Lead history command receipt (isolated PG)',
  () => {
    let db: PrismaClient;
    let peer: PrismaClient;
    let workspaceId: string;
    let sourceId: string;
    let accountId: string;
    let actor: string;
    let teammate: string;
    let managerUserId: string;
    let manage = true;
    let live = true;
    let granted = true;
    const worker = { wake: jest.fn() };
    const executor = { wake: jest.fn() };
    let first: TelegramLeadHistoryCommandService;
    let second: TelegramLeadHistoryCommandService;
    let policy: TelegramLeadPolicy;
    const command = (
      kind: LeadHistoryCommandInput['kind'],
      expectedGenerationId: string | null = null,
    ): LeadHistoryCommandInput => ({
      kind,
      expectedGenerationId,
      clientCommandId: randomUUID(),
    });

    function makeService(client: PrismaService) {
      return new TelegramLeadHistoryCommandService(
        client,
        policy,
        new TelegramLeadReconciliationService(client, policy),
        worker as unknown as TelegramLeadHistoryWorker,
        executor as unknown as TelegramLeadAnalysisExecutor,
        {
          liveAccountIds: () => (live ? [accountId] : []),
        } as unknown as TelegramCrmRuntimeManager,
      );
    }
    beforeAll(() => {
      const parsed = new URL(url!);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))
        throw new Error(
          'Receipt regression requires isolated localhost PostgreSQL',
        );
      db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url! }),
      });
      peer = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url! }),
      });
    });
    beforeEach(async () => {
      workspaceId = randomUUID();
      sourceId = randomUUID();
      actor = randomUUID();
      teammate = randomUUID();
      managerUserId = actor;
      accountId = randomUUID();
      manage = true;
      live = true;
      granted = true;
      worker.wake.mockClear();
      executor.wake.mockClear();
      await db.user.createMany({
        data: [actor, teammate].map((id) => ({
          id,
          email: `lead-command-${id}@example.invalid`,
          name: 'Synthetic',
          passwordHash: 'fixture',
        })),
      });
      await db.workspace.create({
        data: { id: workspaceId, name: 'Synthetic receipt scope' },
      });
      await db.workspaceMember.createMany({
        data: [actor, teammate].map((userId) => ({
          userId,
          workspaceId,
          role: 'owner' as const,
        })),
      });
      const lockedAuth = new WorkspaceAuthorizationService(
        db as PrismaService,
        {} as RequestContextService,
        { headers: { 'x-workspace-id': workspaceId } } as unknown as Request,
      );
      await db.telegramUserAccountIntegration.create({
        data: {
          id: accountId,
          workspaceId,
          label: 'Synthetic account',
          apiId: '1',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
          sessionEncrypted: 'fixture',
          sessionIv: 'fixture',
          sessionAuthTag: 'fixture',
          status: 'connected',
          isActive: true,
          crmSyncEnabled: true,
          telegramUserId: '42',
        },
      });
      await db.telegramLeadSource.create({
        data: {
          id: sourceId,
          workspaceId,
          accountId,
          channelId: '123456',
          type: 'TELEGRAM_CHANNEL',
          normalizedKey: 'telegram:channel:' + sourceId,
          title: 'Synthetic source',
          accessType: 'SUBSCRIBED_CHANNEL',
          processingReference: 'fixture-policy',
          monitoringState: 'ACTIVE',
          monitoringActorUserId: actor,
        },
      });
      const access = (userId: string, capability: string) => {
        if (capability !== 'view' && (userId !== managerUserId || !manage))
          throw new ForbiddenException('LEAD_FIXTURE_DENIED');
        return { workspaceId };
      };
      policy = {
        refresh: jest.fn().mockResolvedValue(undefined),
        access: jest.fn().mockImplementation(access),
        source: jest
          .fn()
          .mockImplementation(
            async (userId: string, id: string, capability: string) => {
              access(userId, capability);
              const source = await db.telegramLeadSource.findFirst({
                where: { workspaceId, id },
              });
              if (!source) throw new NotFoundException('LEAD_SOURCE_NOT_FOUND');
              return source;
            },
          ),
        assertProcessing: jest.fn(() => {
          if (!granted)
            throw new ForbiddenException('LEAD_FIXTURE_GRANT_REVOKED');
        }),
        granted: jest.fn(() => granted),
        assertControlInTransaction: jest.fn(
          (tx, userId: string, scopeId: string, enabled: boolean) =>
            lockedAuth.requireInTransaction(
              tx as import('@prisma/client').Prisma.TransactionClient,
              userId,
              scopeId,
              [
                'adSales.crm.view',
                'adSales.leads.view',
                'adSales.leads.manage',
                ...(enabled
                  ? ['adSales.leads.analyze', 'operations.executeAi']
                  : []),
              ],
            ),
        ),

        configuration: jest.fn((userId: string) =>
          Promise.resolve({
            enabled: true,
            canManage: userId === managerUserId && manage,
            canAnalyze: userId === managerUserId && manage,
          }),
        ),
        account: jest.fn().mockResolvedValue({ id: accountId, workspaceId }),
      } as unknown as TelegramLeadPolicy;
      first = makeService(db as PrismaService);
      second = makeService(peer as PrismaService);
    });
    afterEach(async () => {
      await db.workspace.deleteMany({ where: { id: workspaceId } });
      await db.user.deleteMany({ where: { id: { in: [actor, teammate] } } });
    });
    afterAll(async () => {
      await Promise.all([db?.$disconnect(), peer?.$disconnect()]);
    });

    it('atomically accepts concurrent exact command replay once and scopes immutable receipts', async () => {
      const input = command('START');
      const [a, b] = await Promise.all([
        first.admit(actor, sourceId, input),
        second.admit(actor, sourceId, input),
      ]);
      expect(a).toEqual(b);
      expect(a.collection).toMatchObject({
        status: 'RUNNING',
        pages: 0,
        received: 0,
        generationId: a.generationId,
      });
      expect(a.analysisEnabled).toBe(true);
      expect(
        Date.parse(a.collection!.startedAt) -
          Date.parse(a.collection!.cutoffAt),
      ).toBe(90 * 86_400_000);
      expect(a.generationId).not.toBeNull();
      expect(
        await db.telegramLeadHistoryCommand.count({ where: { workspaceId } }),
      ).toBe(1);
      expect(
        await db.telegramLeadHistoryJob.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({
        status: HISTORY_RUNNING,
        generationId: a.generationId,
      });
      expect(
        await db.telegramLeadAutoConfig.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({ enabled: true, reconcileGeneration: 1 });
      expect(
        await first.receipt(actor, sourceId, input.clientCommandId),
      ).toEqual(a);
      expect(await first.list(actor, sourceId)).toEqual([a]);
      expect(await first.list(teammate, sourceId)).toEqual([]);
      await expect(
        first.receipt(teammate, sourceId, input.clientCommandId),
      ).rejects.toThrow('LEAD_HISTORY_COMMAND_NOT_FOUND');
      await expect(
        first.admit(actor, sourceId, { ...input, kind: 'PAUSE' }),
      ).rejects.toThrow('LEAD_HISTORY_COMMAND_ID_REUSED');
      manage = false;
      expect(await first.admit(actor, sourceId, input)).toEqual(a); // view-authorized receipt replay, no new admission
      await expect(
        first.admit(actor, sourceId, command('PAUSE', a.generationId)),
      ).rejects.toThrow('LEAD_FIXTURE_DENIED');
    });

    it('does not admit work without live account and explicit current processing authorization', async () => {
      live = false;
      await expect(
        first.admit(actor, sourceId, command('START')),
      ).rejects.toThrow('LEAD_EXISTING_LIVE_ACCOUNT_REQUIRED');
      live = true;
      granted = false;
      await expect(
        first.admit(actor, sourceId, command('START')),
      ).rejects.toThrow('LEAD_FIXTURE_GRANT_REVOKED');
      expect(
        await db.telegramLeadHistoryCommand.count({ where: { workspaceId } }),
      ).toBe(0);
      expect(
        await db.telegramLeadHistoryJob.count({ where: { workspaceId } }),
      ).toBe(0);
      expect(
        await db.telegramLeadAutoConfig.count({ where: { workspaceId } }),
      ).toBe(0);
    });

    it('projects controls from the current actor, live account and frozen binding', async () => {
      const reads = new TelegramLeadHistoryJobService(
        db as PrismaService,
        policy,
        {
          liveAccountIds: () => (live ? [accountId] : []),
        } as unknown as TelegramCrmRuntimeManager,
      );
      expect((await reads.progress(actor, sourceId)).controls).toMatchObject({
        canStart: true,
        canPause: false,
        canResume: false,
      });
      expect((await reads.progress(teammate, sourceId)).controls).toMatchObject(
        { canStart: false, canPause: false, canResume: false },
      );
      const start = await first.admit(actor, sourceId, command('START'));
      expect((await reads.progress(actor, sourceId)).controls).toMatchObject({
        canStart: false,
        canPause: true,
        canResume: false,
      });
      await first.admit(actor, sourceId, command('PAUSE', start.generationId));
      await peer.telegramUserAccountIntegration.update({
        where: { id: accountId },
        data: { sessionEncrypted: 'rotated-fixture' },
      });
      expect((await reads.progress(actor, sourceId)).controls).toMatchObject({
        canStart: true,
        canResume: false,
        restartRequired: true,
      });
      live = false;
      expect((await reads.progress(actor, sourceId)).controls?.canStart).toBe(
        false,
      );
    });

    it('preserves receipts across explicit new generations and rejects stale controls before AI config effects', async () => {
      const input = command('START');
      const old = await first.admit(actor, sourceId, input);
      await db.telegramLeadHistoryJob.updateMany({
        where: { workspaceId, sourceId },
        data: { status: 'COMPLETED', pages: 3, received: 120 },
      });
      const next = await first.admit(
        actor,
        sourceId,
        command('START', old.generationId),
      );
      expect(next.generationId).not.toBe(old.generationId);
      const wakes = worker.wake.mock.calls.length;
      expect(await first.admit(actor, sourceId, input)).toEqual(old);
      expect(worker.wake).toHaveBeenCalledTimes(wakes);
      await expect(
        second.admit(actor, sourceId, command('PAUSE', old.generationId)),
      ).rejects.toThrow('LEAD_HISTORY_GENERATION_CHANGED');
      expect(
        await db.telegramLeadAutoConfig.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({ enabled: true });
      expect(
        await db.telegramLeadHistoryJob.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({
        generationId: next.generationId,
        status: HISTORY_RUNNING,
        pages: 0,
      });
      expect(await first.list(actor, sourceId)).toHaveLength(2);
    });

    it.each(['membership', 'role'] as const)(
      'rejects admission if %s authorization is revoked while waiting on the workspace lock',
      async (revoke) => {
        let roleId: string | undefined;
        if (revoke === 'role') {
          const role = await db.workspaceRoleDefinition.create({
            data: {
              workspaceId,
              name: 'Synthetic control role',
              mode: 'DENYLIST',
            },
          });
          roleId = role.id;
          await db.workspaceMember.updateMany({
            where: { workspaceId, userId: actor },
            data: { role: 'member' },
          });
          await db.workspaceMember.updateMany({
            where: { workspaceId, userId: actor },
            data: { roleDefinitionId: role.id },
          });
        }
        await db.$transaction((tx) =>
          policy.assertControlInTransaction(tx, actor, workspaceId, true),
        );
        let entered!: () => void, release!: () => void;
        const waiting = new Promise<void>((resolve) => {
          entered = resolve;
        });
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        const blocker = peer.$transaction(async (tx) => {
          await acquirePostgresTransactionLock(
            tx,
            `lead-discovery:${workspaceId}`,
          );
          entered();
          await held;
          if (revoke === 'membership')
            await tx.workspaceMember.deleteMany({
              where: { workspaceId, userId: actor },
            });
          else {
            await tx.workspaceRoleDefinition.update({
              where: { id: roleId! },
              data: { version: { increment: 1 } },
            });
            await tx.workspaceRolePermission.create({
              data: {
                roleId: roleId!,
                permissionKey: 'operations.executeAi',
                effect: 'DENY',
              },
            });
          }
        });
        await waiting;
        const pending = first.admit(actor, sourceId, command('START'));
        // Preflight has seen the old authorization and is blocked on the DB lock.
        for (
          let i = 0;
          i < 100 && !(policy.account as jest.Mock).mock.calls.length;
          i++
        )
          await new Promise((resolve) => setTimeout(resolve, 5));
        release();
        await blocker;
        await expect(pending).rejects.toThrow(
          revoke === 'membership'
            ? 'Access denied for this workspace'
            : 'Missing workspace permission: operations.executeAi',
        );
        expect(
          await db.telegramLeadHistoryCommand.count({ where: { workspaceId } }),
        ).toBe(0);
        expect(
          await db.telegramLeadHistoryJob.count({ where: { workspaceId } }),
        ).toBe(0);
        expect(
          await db.telegramLeadAutoConfig.count({ where: { workspaceId } }),
        ).toBe(0);
      },
    );

    it('re-wakes accepted analysis-only resume for current monitoring actor after lost wake', async () => {
      const start = await first.admit(actor, sourceId, command('START'));
      await db.telegramLeadHistoryJob.updateMany({
        where: { workspaceId, sourceId },
        data: { status: 'COMPLETED', pages: 1 },
      });
      await first.admit(actor, sourceId, command('PAUSE', start.generationId));
      await db.telegramLeadSource.update({
        where: { id: sourceId },
        data: { monitoringActorUserId: teammate },
      });
      managerUserId = teammate;
      const input = command('RESUME', start.generationId);
      const resumed = await first.admit(teammate, sourceId, input);
      expect(resumed.collection?.status).toBe('COMPLETED');
      expect(resumed.analysisEnabled).toBe(true);
      executor.wake.mockClear(); // simulate missing wake after committed durable ACK
      expect(
        await second.receipt(teammate, sourceId, input.clientCommandId),
      ).toEqual(resumed);
      expect(executor.wake).toHaveBeenCalledWith({
        userId: teammate,
        workspaceId,
        sourceId,
      });
      expect(
        await db.telegramLeadHistoryJob.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({ actorUserId: actor, status: 'COMPLETED' });
    });

    it('rolls job and config back together if durable receipt creation fails', async () => {
      const failing = db.$extends({
        query: {
          telegramLeadHistoryCommand: {
            create() {
              throw new Error('fixture receipt write unavailable');
            },
          },
        },
      });
      const service = makeService(failing as unknown as PrismaService);
      await expect(
        service.admit(actor, sourceId, command('START')),
      ).rejects.toThrow('fixture receipt write unavailable');
      expect(
        await db.telegramLeadHistoryCommand.count({ where: { workspaceId } }),
      ).toBe(0);
      expect(
        await db.telegramLeadHistoryJob.count({ where: { workspaceId } }),
      ).toBe(0);
      expect(
        await db.telegramLeadAutoConfig.count({ where: { workspaceId } }),
      ).toBe(0);
      expect(worker.wake).not.toHaveBeenCalled();
      expect(executor.wake).not.toHaveBeenCalled();
    });

    it('pauses a live claim atomically and does not enable analysis for a changed binding on resume', async () => {
      const start = await first.admit(actor, sourceId, command('START'));
      await db.telegramLeadHistoryJob.updateMany({
        where: { workspaceId, sourceId },
        data: {
          leaseToken: 'fixture-live',
          leaseUntil: new Date(Date.now() + 60_000),
          pages: 1,
          beforeId: 100,
          received: 50,
        },
      });
      const paused = await second.admit(
        actor,
        sourceId,
        command('PAUSE', start.generationId),
      );
      expect(paused.collection).toMatchObject({
        status: 'PAUSING',
        pages: 1,
        received: 50,
      });
      expect(paused.analysisEnabled).toBe(false);
      expect(
        await db.telegramLeadHistoryJob.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({
        status: HISTORY_PAUSING,
        leaseToken: 'fixture-live',
        beforeId: 100,
      });
      await expect(
        first.admit(actor, sourceId, command('RESUME', start.generationId)),
      ).rejects.toThrow('LEAD_HISTORY_COMMAND_CONFLICT');
      await db.telegramLeadHistoryJob.updateMany({
        where: { workspaceId, sourceId },
        data: { status: 'PAUSED', leaseToken: null, leaseUntil: null },
      });
      await peer.telegramUserAccountIntegration.update({
        where: { id: accountId },
        data: { sessionEncrypted: 'rotated-fixture' },
      });
      await expect(
        first.admit(actor, sourceId, command('RESUME', start.generationId)),
      ).rejects.toThrow('LEAD_HISTORY_SOURCE_CHANGED');
      expect(
        await db.telegramLeadAutoConfig.findFirstOrThrow({
          where: { workspaceId, sourceId },
        }),
      ).toMatchObject({ enabled: false });
      expect(
        await db.telegramLeadHistoryCommand.count({ where: { workspaceId } }),
      ).toBe(2);
      const restarted = await first.admit(
        actor,
        sourceId,
        command('START', start.generationId),
      );
      expect(restarted.generationId).not.toBe(start.generationId);
      expect(restarted.collection).toMatchObject({
        status: 'RUNNING',
        pages: 0,
        received: 0,
      });
    });
    it('exposes validated 202 commands and exact GET receipt, with legacy mutation routes fenced', async () => {
      const module = await Test.createTestingModule({
        controllers: [TelegramLeadDiscoveryController],
        providers: [
          { provide: TelegramLeadHistoryCommandService, useValue: first },
        ],
      })
        .useMocker(() => ({}))
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate(ctx: ExecutionContext) {
            const req = ctx
              .switchToHttp()
              .getRequest<Request & { user: { sub: string } }>();
            req.user = { sub: actor };
            return true;
          },
        })
        .compile();
      const app = module.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.init();
      const server = app.getHttpServer() as Server;
      const path = `/telegram-crm/lead-discovery/sources/${sourceId}/autopilot`;
      try {
        await request(server)
          .post(path + '/start')
          .expect(409);
        expect(
          await db.telegramLeadAutoConfig.count({ where: { workspaceId } }),
        ).toBe(0);
        await request(server)
          .post(path + '/commands')
          .send({ clientCommandId: randomUUID(), kind: 'START' })
          .expect(400);
        const input = command('START');
        const accepted = await request(server)
          .post(path + '/commands')
          .send(input)
          .expect(202);
        expect(accepted.body).toMatchObject({
          sourceId,
          clientCommandId: input.clientCommandId,
          kind: 'START',
          analysisEnabled: true,
        });
        const replay = await request(server)
          .get(path + '/commands/' + input.clientCommandId)
          .expect(200);
        expect(replay.body).toEqual(accepted.body);
        expect(replay.headers['cache-control']).toBe('no-store');
      } finally {
        await app.close();
      }
    });
  },
);
