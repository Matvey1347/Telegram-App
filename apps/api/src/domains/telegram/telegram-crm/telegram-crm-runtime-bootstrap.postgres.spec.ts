import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContextIdFactory } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../../../prisma/prisma.module';
import { PrismaService } from '../../../prisma/prisma.service';
import { CommonModule } from '../../../common/common.module';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { TelegramCrmMtprotoAdapter } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.adapter';
import { TelegramCrmInitialSyncService } from './telegram-crm-initial-sync.service';
import { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';
import { TelegramCrmAccountSessionService } from './telegram-crm-account-session.service';
import { TelegramCrmModule } from './telegram-crm.module';

const database =
  process.env.CRM_RUNTIME_TEST_DATABASE_URL ??
  process.env.PUBLICATION_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/_qa_|_test$/.test(target.pathname)
  )
    throw new Error('CRM runtime tests require a disposable local database');
  const actual = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
  if (
    !actual ||
    actual.host !== target.host ||
    actual.pathname !== target.pathname
  )
    throw new Error(
      'CRM runtime tests require the application database to match the local test database',
    );
}

(database ? describe : describe.skip)('CRM runtime module bootstrap', () => {
  it.each(['normal', 'reimport', 'held'] as const)(
    'starts the real module safely (mode=%s)',
    async (mode) => {
      const reimport = mode === 'reimport';
      const held = mode === 'held';
      const checkpoint = { pts: 1, qts: 0, date: 1, seq: 1 };
      const difference = {
        updates: [],
        peers: [],
        checkpoint,
        final: true,
        tooLong: false,
      };
      const getDifference = jest.fn();
      if (reimport)
        getDifference.mockResolvedValueOnce({
          ...difference,
          final: false,
          tooLong: true,
        });
      getDifference.mockResolvedValue(difference);
      const handle = {
        onUpdate: jest.fn().mockReturnValue(jest.fn()),
        close: jest.fn(),
        getState: jest.fn().mockResolvedValue(checkpoint),
        getDifference,
        listPrivateDialogs: jest.fn().mockResolvedValue({
          dialogs: [],
          scanned: 0,
          nextCursor: null,
          exhausted: true,
        }),
      };
      let leaseBeforeOpen = false;
      const open = jest.fn(async () => {
        leaseBeforeOpen = Boolean(
          await prisma.scheduledTaskLease.findUnique({
            where: { lockKey: 'telegram-crm-runtime' },
          }),
        );
        return handle;
      });
      const warnings: string[] = [];
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation((message: unknown) => {
          if (typeof message === 'string') warnings.push(message);
        });
      const module = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
          PrismaModule,
          CommonModule,
          TelegramCrmModule,
        ],
      })
        .overrideProvider(TelegramCrmMtprotoAdapter)
        .useValue({ open })
        .compile();
      const prisma = module.get(PrismaService);
      // get(), rather than resolve(), also proves that the runtime is a singleton.
      const bootstrap = jest.spyOn(
        module.get(TelegramCrmRuntimeManager),
        'onApplicationBootstrap',
      );
      const startup = jest.spyOn(
        module.get(TelegramCrmAccountSessionService),
        'startupAccounts',
      );
      const workspaceId = randomUUID();
      const accountId = randomUUID();
      const userId = randomUUID();
      const memberId = randomUUID();
      const encryption = module.get(TokenEncryptionService);
      const hash = encryption.encrypt('test-hash');
      const session = encryption.encrypt('test-session');
      try {
        await prisma.workspace.create({
          data: { id: workspaceId, name: 'runtime-test' },
        });
        await prisma.user.create({
          data: {
            id: userId,
            email: `${userId}@example.test`,
            name: 'test',
            passwordHash: 'test',
          },
        });
        await prisma.workspaceMember.create({
          data: { id: memberId, workspaceId, userId, role: 'owner' },
        });
        await prisma.telegramUserAccountIntegration.create({
          data: {
            id: accountId,
            workspaceId,
            assignedMemberId: memberId,
            label: 'runtime-test',
            apiId: '1',
            apiHashEncrypted: hash.encrypted,
            apiHashIv: hash.iv,
            apiHashAuthTag: hash.authTag,
            sessionEncrypted: session.encrypted,
            sessionIv: session.iv,
            sessionAuthTag: session.authTag,
            status: 'connected',
            isActive: true,
            crmSyncEnabled: true,
          },
        });
        if (reimport)
          await prisma.telegramCrmAccountSyncState.create({
            data: {
              mtprotoAccountId: accountId,
              workspaceId,
              incrementalCheckpoint: JSON.stringify(checkpoint),
            },
          });
        if (held)
          await prisma.scheduledTaskLease.create({
            data: {
              lockKey: 'telegram-crm-runtime',
              taskKey: 'telegram-crm-runtime',
              ownerId: workspaceId,
              expiresAt: new Date(Date.now() + 120_000),
            },
          });
        await module.init();
        const startupLog = warnings.filter((line) =>
          line.startsWith('Telegram CRM runtime startup '),
        );
        expect(startupLog).toHaveLength(1);
        expect(
          JSON.parse(
            startupLog[0].slice('Telegram CRM runtime startup '.length),
          ),
        ).toEqual({
          runtimeEnabled: true,
          proxyConfigured: false,
          ownerPortConfigured: false,
          ownerPortMatches: true,
          leaseServicePresent: true,
          initialSyncPresent: true,
          accounts: 1,
          leaseAcquired: !held,
        });
        if (held) {
          expect(open).not.toHaveBeenCalled();
          expect(
            (
              await prisma.scheduledTaskLease.findUnique({
                where: { lockKey: 'telegram-crm-runtime' },
              })
            )?.ownerId,
          ).toBe(workspaceId);
          return;
        }
        const deadline = Date.now() + 5_000;
        let state = await prisma.telegramCrmAccountSyncState.findUnique({
          where: { mtprotoAccountId: accountId },
        });
        while (
          Date.now() < deadline &&
          (state?.status !== 'IDLE' ||
            (reimport && getDifference.mock.calls.length < 2))
        ) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          state = await prisma.telegramCrmAccountSyncState.findUnique({
            where: { mtprotoAccountId: accountId },
          });
        }
        expect(bootstrap).toHaveBeenCalledTimes(1);
        expect(startup).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
        expect(leaseBeforeOpen).toBe(true);
        expect(state?.status).toBe('IDLE');
        if (reimport) expect(handle.listPrivateDialogs).toHaveBeenCalled();
        if (!reimport) {
          const firstContext = ContextIdFactory.create();
          const secondContext = ContextIdFactory.create();
          module.registerRequestByContextId(
            { headers: { 'x-workspace-id': workspaceId } },
            firstContext,
          );
          module.registerRequestByContextId(
            { headers: { 'x-workspace-id': workspaceId } },
            secondContext,
          );
          const firstSync = await module.resolve(
            TelegramCrmInitialSyncService,
            firstContext,
            { strict: false },
          );
          const secondSync = await module.resolve(
            TelegramCrmInitialSyncService,
            secondContext,
            { strict: false },
          );
          let finish!: (value: object) => void;
          handle.listPrivateDialogs.mockReturnValueOnce(
            new Promise((resolve) => {
              finish = resolve;
            }),
          );
          const first = firstSync.run(userId, accountId);
          const listDeadline = Date.now() + 5_000;
          while (
            !handle.listPrivateDialogs.mock.calls.length &&
            Date.now() < listDeadline
          )
            await new Promise((resolve) => setTimeout(resolve, 20));
          expect(handle.listPrivateDialogs).toHaveBeenCalledTimes(1);
          const second = secondSync.run(userId, accountId);
          await new Promise((resolve) => setTimeout(resolve, 100));
          expect(handle.listPrivateDialogs).toHaveBeenCalledTimes(1);
          finish({
            dialogs: [],
            scanned: 0,
            nextCursor: null,
            exhausted: true,
          });
          await Promise.all([first, second]);
        }
      } finally {
        await module.close();
        if (held)
          await prisma.scheduledTaskLease.deleteMany({
            where: { lockKey: 'telegram-crm-runtime', ownerId: workspaceId },
          });
        await prisma.workspace.deleteMany({ where: { id: workspaceId } });
        await prisma.user.deleteMany({ where: { id: userId } });
        await prisma.$disconnect();
        warn.mockRestore();
      }
    },
    30_000,
  );
});
