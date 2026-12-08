import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type TelegramCrmScheduleSyncAccount,
  type TelegramCrmScheduleSyncOperation,
} from '@prisma/client';
import type {
  CrmScheduleSyncCommand,
  CrmScheduleSyncOperation,
  CrmScheduleSyncAccountResult,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { wakeAfterDurableAdmission } from '../../../common/wake-after-durable-admission';
import {
  readTelegramImportClock,
  validateTelegramImportCommand,
} from '../telegram-channels/telegram-import-operation-time';
import { crmRuntimeAccountSelect } from './telegram-crm-account-session.service';
import { crmRuntimeSessionKey } from './telegram-crm-runtime.policy';
import { TelegramCrmScheduleSyncWorker } from './telegram-crm-schedule-sync-operation.worker';

const activeStatuses = ['PENDING', 'RUNNING'] as const;
const maximumAccounts = 100;
const maximumTargets = 10000;
type Header = TelegramCrmScheduleSyncOperation & {
  accounts: TelegramCrmScheduleSyncAccount[];
};
type Counts = Pick<
  CrmScheduleSyncAccountResult,
  | 'total'
  | 'checked'
  | 'failed'
  | 'stale'
  | 'cancelled'
  | 'scheduledDialogs'
  | 'updatedDialogs'
>;
const emptyCounts: Counts = {
  total: 0,
  checked: 0,
  failed: 0,
  stale: 0,
  cancelled: 0,
  scheduledDialogs: 0,
  updatedDialogs: 0,
};

async function receipts(
  db: Prisma.TransactionClient,
  rows: Header[],
): Promise<CrmScheduleSyncOperation[]> {
  const stageIds = rows.flatMap((row) =>
    row.accounts.map((account) => account.id),
  );
  const counts = stageIds.length
    ? await db.$queryRaw<(Counts & { id: string })[]>`
    SELECT "accountStageId"::text AS id, COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status IN ('SUCCESS','FAILED','STALE'))::int AS checked,
      COUNT(*) FILTER (WHERE status='FAILED')::int AS failed,
      COUNT(*) FILTER (WHERE status='STALE')::int AS stale,
      COUNT(*) FILTER (WHERE status='CANCELLED')::int AS cancelled,
      COUNT(*) FILTER (WHERE status='SUCCESS' AND "scheduledCount">0)::int AS "scheduledDialogs",
      COUNT(*) FILTER (WHERE "updated")::int AS "updatedDialogs"
    FROM "TelegramCrmScheduleSyncTarget" WHERE "accountStageId"=ANY(${stageIds}::uuid[]) GROUP BY "accountStageId"`
    : [];
  const byStage = new Map(counts.map(({ id, ...count }) => [id, count]));
  return rows.map((row) => {
    const accounts = [...row.accounts]
      .sort((a, b) => a.accountId.localeCompare(b.accountId))
      .map((account) => ({
        accountId: account.accountId,
        accountLabel: account.accountLabel,
        initialPhase:
          account.initialPhase as CrmScheduleSyncAccountResult['initialPhase'],
        scannedDialogs: account.scannedDialogs,
        importedPeers: account.importedPeers,
        importedConversations: account.importedConversations,
        importedMessages: account.importedMessages,
        historyFailures: account.historyFailures,
        status: account.status,
        errorCode: account.errorCode,
        ...(byStage.get(account.id) ?? emptyCounts),
      }));
    const total = accounts.reduce(
      (sum, account) => ({
        total: sum.total + account.total,
        checked: sum.checked + account.checked,
        failed: sum.failed + account.failed,
        stale: sum.stale + account.stale,
        cancelled: sum.cancelled + account.cancelled,
        scheduledDialogs: sum.scheduledDialogs + account.scheduledDialogs,
        updatedDialogs: sum.updatedDialogs + account.updatedDialogs,
      }),
      emptyCounts,
    );
    const active = accounts.some(
      (account) => account.status === 'PENDING' || account.status === 'RUNNING',
    );
    const failures =
      total.failed +
      total.stale +
      accounts.reduce((sum, account) => sum + account.historyFailures, 0);
    const hadSuccess =
      total.checked > total.failed + total.stale ||
      accounts.some(
        (account) =>
          account.importedConversations > 0 ||
          account.importedMessages > 0 ||
          account.status === 'SUCCESS',
      );
    const hadFailure =
      failures > 0 ||
      accounts.some(
        (account) =>
          account.status === 'FAILED' ||
          account.status === 'PARTIAL' ||
          account.status === 'STALE',
      );
    const hadCancellation = accounts.some(
      (account) => account.status === 'CANCELLED',
    );
    return {
      id: row.id,
      clientCommandId: row.clientCommandId,
      accountIds: row.accountIds,
      mode: row.mode as CrmScheduleSyncOperation['mode'],
      acceptedAt: row.acceptedAt.toISOString(),
      updatedAt: new Date(
        Math.max(
          +row.acceptedAt,
          ...row.accounts.map((account) => +account.updatedAt),
        ),
      ).toISOString(),
      status: active
        ? accounts.some((account) => account.status === 'RUNNING')
          ? 'RUNNING'
          : 'PENDING'
        : hadFailure || hadCancellation
          ? hadSuccess
            ? 'PARTIAL'
            : hadFailure
              ? 'FAILED'
              : 'CANCELLED'
          : 'SUCCESS',
      canCancel: active,
      ...total,
      accounts,
    };
  });
}

@Injectable()
export class TelegramCrmScheduleSyncOperations {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly worker: TelegramCrmScheduleSyncWorker,
  ) {}
  private async scope(actorUserId: string) {
    const { workspaceId } = await this.authorization.require(
      actorUserId,
      'adSales.crm.editAny',
    );
    return { workspaceId, actorUserId };
  }
  async admit(actorUserId: string, input: CrmScheduleSyncCommand) {
    const scope = await this.scope(actorUserId);
    const accountIds = [...new Set(input.accountIds)].sort();
    const mode = input.mode ?? 'SCHEDULES';
    if (mode !== 'SCHEDULES' && mode !== 'FULL')
      throw new BadRequestException('CRM_SYNC_MODE_INVALID');
    if (!accountIds.length || accountIds.length > maximumAccounts)
      throw new BadRequestException('CRM_SCHEDULE_SYNC_ACCOUNT_LIMIT');
    const key = {
      ...scope,
      clientCommandId: input.clientCommandId.toLowerCase(),
    };
    return wakeAfterDurableAdmission(
      async () => {
        try {
          return await this.prisma.$transaction(
            async (tx) => {
              await acquirePostgresTransactionLock(
                tx,
                `crm-schedule-sync:${scope.workspaceId}`,
              );
              const access = await this.authorization.requireInTransaction(
                tx,
                actorUserId,
                scope.workspaceId,
                ['adSales.crm.editAny'],
              );
              const existing =
                await tx.telegramCrmScheduleSyncOperation.findUnique({
                  where: { workspaceId_actorUserId_clientCommandId: key },
                  include: { accounts: true },
                });
              if (existing) {
                if (
                  JSON.stringify(existing.accountIds) !==
                    JSON.stringify(accountIds) ||
                  existing.mode !== mode
                )
                  throw new ConflictException(
                    'CRM_SCHEDULE_SYNC_COMMAND_CONFLICT',
                  );
                return (await receipts(tx, [existing]))[0];
              }
              const now = await readTelegramImportClock(tx);
              validateTelegramImportCommand(
                key.clientCommandId,
                now,
                'CRM_SCHEDULE_SYNC',
              );
              if (!this.worker.canRun())
                throw new ConflictException(
                  'CRM_SCHEDULE_SYNC_RUNTIME_UNAVAILABLE',
                );
              const active = await tx.telegramCrmScheduleSyncOperation.count({
                where: {
                  ...scope,
                  accounts: { some: { status: { in: [...activeStatuses] } } },
                },
              });
              if (active >= 20)
                throw new ConflictException('CRM_SCHEDULE_SYNC_ACTIVE_LIMIT');
              const accounts = await tx.telegramUserAccountIntegration.findMany(
                {
                  where: {
                    workspaceId: scope.workspaceId,
                    id: { in: accountIds },
                  },
                  select: {
                    ...crmRuntimeAccountSelect,
                    manualSyncRetryAfter: true,
                  },
                  orderBy: { id: 'asc' },
                },
              );
              if (accounts.length !== accountIds.length)
                throw new NotFoundException('CRM account not found');
              const bindings = accounts.map((account) => ({
                account,
                bindingKey: crmRuntimeSessionKey(account),
              }));
              const syncStates =
                mode === 'FULL'
                  ? await tx.telegramCrmAccountSyncState.findMany({
                      where: {
                        workspaceId: scope.workspaceId,
                        mtprotoAccountId: { in: accountIds },
                      },
                      select: {
                        mtprotoAccountId: true,
                        initialImportStatus: true,
                        initialImportCursor: true,
                      },
                    })
                  : [];
              const stateByAccount = new Map(
                syncStates.map((state) => [state.mtprotoAccountId, state]),
              );
              const conversations =
                mode === 'FULL'
                  ? []
                  : await tx.telegramCrmConversation.findMany({
                      where: {
                        workspaceId: scope.workspaceId,
                        mtprotoAccountId: { in: accountIds },
                      },
                      orderBy: [{ mtprotoAccountId: 'asc' }, { id: 'asc' }],
                      select: {
                        id: true,
                        mtprotoAccountId: true,
                        peer: { select: { telegramUserId: true } },
                      },
                      take: maximumTargets + 1,
                    });
              if (conversations.length > maximumTargets)
                throw new BadRequestException(
                  'CRM_SCHEDULE_SYNC_CONVERSATION_LIMIT',
                );
              const byAccount = new Map<string, typeof conversations>();
              for (const conversation of conversations) {
                const current =
                  byAccount.get(conversation.mtprotoAccountId) ?? [];
                current.push(conversation);
                byAccount.set(conversation.mtprotoAccountId, current);
              }
              const expired =
                await tx.telegramCrmScheduleSyncOperation.findMany({
                  where: {
                    ...scope,
                    acceptedAt: { lt: new Date(+now - 30 * 86400_000) },
                    accounts: { none: { status: { in: [...activeStatuses] } } },
                  },
                  select: { id: true },
                  orderBy: { acceptedAt: 'asc' },
                  take: 100,
                });
              if (expired.length)
                await tx.telegramCrmScheduleSyncOperation.deleteMany({
                  where: { id: { in: expired.map((row) => row.id) } },
                });
              const operation =
                await tx.telegramCrmScheduleSyncOperation.create({
                  data: { ...key, accountIds, mode, acceptedAt: now },
                });
              const stages =
                await tx.telegramCrmScheduleSyncAccount.createManyAndReturn({
                  data: bindings.map(({ account, bindingKey }) => {
                    const pending =
                      mode === 'FULL' ||
                      Boolean(byAccount.get(account.id)?.length);
                    const state = stateByAccount.get(account.id);
                    return {
                      ...(mode === 'FULL'
                        ? {
                            initialPhase: 'DIALOGS',
                            initialActorMemberId: access.memberId,
                            dialogCursor:
                              state?.initialImportStatus === 'COMPLETED'
                                ? null
                                : (state?.initialImportCursor ?? null),
                            olderHistoryBudget:
                              state?.initialImportStatus === 'COMPLETED'
                                ? 20
                                : 0,
                          }
                        : {}),
                      operationId: operation.id,
                      accountId: account.id,
                      accountLabel: account.label,
                      bindingKey,
                      status: pending ? 'PENDING' : 'SUCCESS',
                      dueAt: pending
                        ? new Date(
                            Math.max(
                              +now,
                              +(account.manualSyncRetryAfter ?? now),
                            ),
                          )
                        : null,
                      updatedAt: now,
                    };
                  }),
                });
              const stageIds = new Map(
                stages.map((stage) => [stage.accountId, stage.id]),
              );
              if (conversations.length)
                await tx.telegramCrmScheduleSyncTarget.createMany({
                  data: conversations.map((conversation) => ({
                    accountStageId: stageIds.get(
                      conversation.mtprotoAccountId,
                    )!,
                    conversationId: conversation.id,
                    telegramUserId: conversation.peer.telegramUserId,
                  })),
                });
              return (
                await receipts(tx, [{ ...operation, accounts: stages }])
              )[0];
            },
            { timeout: 15000 },
          );
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
          )
            throw new ConflictException('CRM_SCHEDULE_SYNC_ACCOUNT_BUSY');
          throw error;
        }
      },
      () => this.worker.wake(),
    );
  }
  async list(actorUserId: string) {
    const scope = await this.scope(actorUserId);
    const options = {
      orderBy: { acceptedAt: 'desc' as const },
      include: { accounts: true },
    };
    const active = await this.prisma.telegramCrmScheduleSyncOperation.findMany({
      ...options,
      where: {
        ...scope,
        accounts: { some: { status: { in: [...activeStatuses] } } },
      },
      take: 20,
    });
    const history =
      active.length < 20
        ? await this.prisma.telegramCrmScheduleSyncOperation.findMany({
            ...options,
            where: {
              ...scope,
              accounts: { none: { status: { in: [...activeStatuses] } } },
            },
            take: 20 - active.length,
          })
        : [];
    return receipts(this.prisma, [
      ...active,
      ...history.filter((row) => !active.some((item) => item.id === row.id)),
    ]);
  }
  async detail(actorUserId: string, id: string) {
    const scope = await this.scope(actorUserId);
    const operation =
      await this.prisma.telegramCrmScheduleSyncOperation.findFirst({
        where: { ...scope, id },
        include: { accounts: true },
      });
    if (!operation)
      throw new NotFoundException('CRM schedule sync receipt not found');
    return (await receipts(this.prisma, [operation]))[0];
  }
  private async targetAccount(
    actorUserId: string,
    id: string,
    accountId: string,
  ) {
    const scope = await this.scope(actorUserId);
    const account = await this.prisma.telegramCrmScheduleSyncAccount.findFirst({
      where: { operationId: id, accountId, operation: scope },
      select: { id: true },
    });
    if (!account)
      throw new NotFoundException('CRM schedule sync receipt not found');
    return account;
  }
  async historyTargets(
    actorUserId: string,
    id: string,
    accountId: string,
    cursor?: string,
  ) {
    const account = await this.targetAccount(actorUserId, id, accountId);
    const rows = await this.prisma.telegramCrmInitialSyncTarget.findMany({
      where: {
        accountStageId: account.id,
        ...(cursor && { conversationId: { gt: cursor } }),
      },
      select: {
        conversationId: true,
        status: true,
        importedMessages: true,
        errorCode: true,
        checkedAt: true,
      },
      orderBy: { conversationId: 'asc' },
      take: 101,
    });
    return {
      items: rows.slice(0, 100),
      nextCursor: rows.length > 100 ? rows[99].conversationId : null,
    };
  }
  async targets(
    actorUserId: string,
    id: string,
    accountId: string,
    cursor?: string,
  ) {
    const account = await this.targetAccount(actorUserId, id, accountId);
    const rows = await this.prisma.telegramCrmScheduleSyncTarget.findMany({
      where: {
        accountStageId: account.id,
        ...(cursor && { conversationId: { gt: cursor } }),
      },
      select: {
        conversationId: true,
        status: true,
        scheduledCount: true,
        updated: true,
        errorCode: true,
        checkedAt: true,
      },
      orderBy: { conversationId: 'asc' },
      take: 101,
    });
    return {
      items: rows.slice(0, 100),
      nextCursor: rows.length > 100 ? rows[99].conversationId : null,
    };
  }
  async cancel(actorUserId: string, id: string) {
    const scope = await this.scope(actorUserId);
    await this.prisma.$transaction(async (tx) => {
      await this.authorization.requireInTransaction(
        tx,
        actorUserId,
        scope.workspaceId,
        ['adSales.crm.editAny'],
      );
      const operation = await tx.telegramCrmScheduleSyncOperation.findFirst({
        where: { id, ...scope },
        include: { accounts: { select: { id: true } } },
      });
      if (!operation)
        throw new NotFoundException('CRM schedule sync receipt not found');
      const now = await readTelegramImportClock(tx);
      await tx.telegramCrmScheduleSyncAccount.updateMany({
        where: { operationId: id, status: { in: [...activeStatuses] } },
        data: {
          status: 'CANCELLED',
          claimToken: null,
          dueAt: null,
          updatedAt: now,
        },
      });
      await tx.telegramCrmInitialSyncTarget.updateMany({
        where: {
          accountStageId: { in: operation.accounts.map((row) => row.id) },
          status: 'PENDING',
        },
        data: { status: 'CANCELLED', checkedAt: now },
      });
      await tx.telegramCrmScheduleSyncTarget.updateMany({
        where: {
          accountStageId: { in: operation.accounts.map((row) => row.id) },
          status: 'PENDING',
        },
        data: { status: 'CANCELLED', checkedAt: now },
      });
    });
    this.worker.wake();
    return this.detail(actorUserId, id);
  }
}
