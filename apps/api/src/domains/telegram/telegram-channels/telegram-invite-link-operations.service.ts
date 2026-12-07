import { wakeAfterDurableAdmission } from '../../../common/wake-after-durable-admission';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  TelegramInviteLinkOperationAdmission,
  TelegramInviteLinkOperationItemInput,
} from '@telegram-system/shared';
import { createHash } from 'node:crypto';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  IMPORT_OPERATION_HISTORY_LIMIT,
  readTelegramImportClock,
  telegramImportPruneBefore,
  validateTelegramImportCommand,
} from './telegram-import-operation-time';
import {
  INVITE_OPERATION_ACTIVE,
  MAX_INVITE_EXPORT_ATTEMPTS,
  inviteOperationInclude,
  inviteOperationView,
} from './telegram-invite-link-operation.store';
import { TelegramInviteLinkOperationWorker } from './telegram-invite-link-operation-worker.service';

const MAX_ITEMS = 100;
type OperationScope = { workspaceId: string; actorUserId: string };

function normalizeItem(item: TelegramInviteLinkOperationItemInput) {
  const title = item.title.trim();
  const channelId = item.channelId.trim();
  const accountId = item.mtprotoAccountId?.trim() || null;
  const expiresAt = item.expiresAt ? new Date(item.expiresAt) : null;
  if (!title || title.length > 32 || !channelId || channelId.length > 128 ||
      (accountId && accountId.length > 128) || (expiresAt && !Number.isFinite(expiresAt.getTime()))) {
    throw new BadRequestException('Invalid invite link request');
  }
  return {
    channelId,
    accountId,
    title,
    requestNeeded: item.requestNeeded !== false,
    expiresAt,
    usageLimit: item.usageLimit ?? null,
    monthlyFeeStars: item.monthlyFeeStars ?? null,
  };
}

@Injectable()
export class TelegramInviteLinkOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly sourceAccess: TelegramSourceAccessService,
    private readonly worker: TelegramInviteLinkOperationWorker,
  ) {}

  async admit(userId: string, input: TelegramInviteLinkOperationAdmission) {
    if (isLocalTelegramBotRuntime()) throw new ForbiddenException('Invite export is unavailable in the local bot runtime');
    const scope = await this.scope(userId);
    if (!input.items.length || input.items.length > MAX_ITEMS)
      throw new BadRequestException('Select between 1 and 100 invite links');
    const items = input.items.map(normalizeItem);
    if (new Set(items.map(({ channelId, title }) => JSON.stringify([channelId, title]))).size !== items.length)
      throw new BadRequestException('Each channel and link name must be unique within a batch');
    const requestHash = createHash('sha256').update(JSON.stringify(items)).digest('hex');
    const { clientCommandId } = input;
    const where = {
      workspaceId_actorUserId_clientCommandId: { ...scope, clientCommandId },
    };
    const replay = (row: Parameters<typeof inviteOperationView>[0]) => {
      if (row.requestHash !== requestHash)
        throw new ConflictException('Invite command already identifies different links');
      const result = inviteOperationView(row);
      if (result.status === 'PENDING' || result.status === 'RUNNING') this.worker.wake();
      return result;
    };
    const existing = await this.prisma.telegramInviteLinkOperation.findUnique({
      where, include: inviteOperationInclude,
    });
    if (existing) return replay(existing);
    const row = await this.prisma.$transaction(async (tx) => {
      await acquirePostgresTransactionLock(tx, `invite-link-operation:${JSON.stringify(scope)}`);
      const prior = await tx.telegramInviteLinkOperation.findUnique({ where, include: inviteOperationInclude });
      if (prior) return prior;
      const member = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "WorkspaceMember" WHERE "workspaceId"=${scope.workspaceId}
          AND "userId"=${scope.actorUserId} FOR SHARE
      `;
      if (!member.length) throw new ForbiddenException('Access denied for this workspace');
      const now = await readTelegramImportClock(tx);
      validateTelegramImportCommand(clientCommandId, now, 'TELEGRAM_INVITE_LINK');
      const active = await tx.telegramInviteLinkOperation.count({
        where: { ...scope, stages: { some: { phase: { in: [...INVITE_OPERATION_ACTIVE] } } } },
      });
      if (active >= IMPORT_OPERATION_HISTORY_LIMIT)
        throw new ConflictException('Too many active invite link operations');
      const unresolved = await tx.telegramInviteLinkStage.findFirst({
        where: { operation: scope, phase: { in: [...INVITE_OPERATION_ACTIVE, 'UNKNOWN'] },
          OR: items.map(({ channelId, title }) => ({ channelId, title })) },
        select: { id: true },
      });
      if (unresolved) throw new ConflictException('An earlier invite link with this name still requires verification');
      const stages = await this.bindStages(tx, scope.workspaceId, items, now);
      await pruneInviteHistory(tx, scope, now);
      return tx.telegramInviteLinkOperation.create({
        data: { ...scope, clientCommandId, requestHash, createdAt: now, stages: { createMany: { data: stages } } },
        include: inviteOperationInclude,
      });
    }).catch((error: unknown) => {
      // A transport failure may hide a committed admission.
      if (!(error instanceof HttpException)) this.worker.wake();
      throw error;
    });
    return replay(row);
  }

  async list(userId: string) {
    const scope = await this.scope(userId);
    const active = await this.prisma.telegramInviteLinkOperation.findMany({
      where: { ...scope, stages: { some: { phase: { in: [...INVITE_OPERATION_ACTIVE] } } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: IMPORT_OPERATION_HISTORY_LIMIT,
      include: inviteOperationInclude,
    });
    const room = IMPORT_OPERATION_HISTORY_LIMIT - active.length;
    const uncertain = room ? await this.prisma.telegramInviteLinkOperation.findMany({
      where: { ...scope, id: { notIn: active.map(row => row.id) }, stages: { some: { phase: 'UNKNOWN' } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: room, include: inviteOperationInclude,
    }) : [];
    const remaining = room - uncertain.length;
    const history = remaining ? await this.prisma.telegramInviteLinkOperation.findMany({
      where: { ...scope, id: { notIn: [...active, ...uncertain].map((row) => row.id) } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: remaining,
      include: inviteOperationInclude,
    }) : [];
    return [...active, ...uncertain, ...history].map(inviteOperationView);
  }

  async detail(userId: string, id: string) {
    return inviteOperationView(await findInviteOperation(this.prisma, await this.scope(userId), id));
  }

  async cancel(userId: string, id: string) {
    const scope = await this.scope(userId);
    const result = await this.prisma.$transaction(async (tx) => {
      await findInviteOperation(tx, scope, id);
      const now = await readTelegramImportClock(tx);
      // PREPARING has no export admission. A racing STARTED transition holds
      // the same stage row, so cancel cannot invalidate an admitted send.
      await tx.telegramInviteLinkStage.updateMany({
        where: { operationId: id, operation: scope, phase: { in: ['PENDING', 'PREPARING'] } },
        data: { phase: 'CANCELLED', owner: null, dueAt: null, updatedAt: now },
      });
      return inviteOperationView(await findInviteOperation(tx, scope, id));
    });
    this.worker.wake();
    return result;
  }

  async retry(userId: string, id: string) {
    if (isLocalTelegramBotRuntime())
      throw new ConflictException('Invite export is unavailable in this runtime');
    const scope = await this.scope(userId);
    return wakeAfterDurableAdmission(
      () => this.prisma.$transaction(async (tx) => {
        await findInviteOperation(tx, scope, id);
        const now = await readTelegramImportClock(tx);
        // FAILED has never crossed STARTED. UNKNOWN and positive receipts
        // retain their outcome and cannot be returned to the send lane.
        await tx.telegramInviteLinkStage.updateMany({
          where: {
            operationId: id,
            operation: scope,
            phase: 'FAILED',
            attempts: { lt: MAX_INVITE_EXPORT_ATTEMPTS },
            receipt: { equals: Prisma.DbNull },
          },
          data: { phase: 'PENDING', owner: null, dueAt: now, updatedAt: now, errorCode: null },
        });
        await tx.telegramInviteLinkStage.updateMany({
          where: { operationId: id, operation: scope, phase: 'UNKNOWN', projectionAttempts: { lt: MAX_INVITE_EXPORT_ATTEMPTS }, receipt: { not: Prisma.DbNull } },
          data: { phase: 'ACKED', owner: null, dueAt: now, updatedAt: now, errorCode: null },
        });
        return inviteOperationView(await findInviteOperation(tx, scope, id));
      }),
      () => this.worker.wake(),
    );
  }

  private async scope(userId: string): Promise<OperationScope> {
    return { workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId), actorUserId: userId };
  }

  private async bindStages(tx: Prisma.TransactionClient, workspaceId: string, items: ReturnType<typeof normalizeItem>[], now: Date) {
    const channelIds = [...new Set(items.map((item) => item.channelId))];
    const [channels, sources] = await Promise.all([
      tx.telegramChannel.findMany({
        where: { id: { in: channelIds }, workspaceId, isActive: true, archivedAt: null },
        select: { id: true, telegramChatId: true },
      }),
      tx.telegramChannelSourceAccess.findMany({
        where: { channelId: { in: channelIds }, workspaceId, sourceType: 'MTPROTO', canManageInviteLinks: true },
        select: {
          channelId: true, sourceId: true, sourceType: true, role: true, canPostMessages: true,
          canEditMessages: true, canDeleteMessages: true, canInviteUsers: true, canManageInviteLinks: true, canViewStats: true,
        },
      }),
    ]);
    if (channels.length !== channelIds.length) throw new NotFoundException('Telegram channel not found');
    const requestedAccountIds = items.flatMap((item) => item.accountId ? [item.accountId] : []);
    const accounts = await tx.telegramUserAccountIntegration.findMany({
      where: {
        workspaceId, isActive: true, status: 'connected', telegramUserId: { not: null },
        sessionEncrypted: { not: null }, sessionIv: { not: null }, sessionAuthTag: { not: null },
        id: { in: [...new Set([...requestedAccountIds, ...sources.map((source) => source.sourceId)])] },
      },
      select: { id: true, telegramUserId: true, isPreferredInviteLinkAccount: true },
    });
    const accountById = new Map(accounts.map((account) => [account.id, account]));
    const chatByChannel = new Map(channels.map((channel) => [channel.id, channel.telegramChatId]));
    return items.map(({ accountId, ...item }, ordinal) => {
      const telegramChatId = chatByChannel.get(item.channelId);
      if (!telegramChatId || !normalizeTelegramChannelId(telegramChatId))
        throw new BadRequestException('Refresh the Telegram channel identity before creating links');
      if (item.expiresAt && item.expiresAt <= now)
        throw new BadRequestException('The invite link expiry must be in the future');
      const fallback = accountId ? undefined : sources
        .filter((source) => source.channelId === item.channelId && accountById.has(source.sourceId))
        .sort((left, right) =>
          Number(accountById.get(right.sourceId)!.isPreferredInviteLinkAccount) -
          Number(accountById.get(left.sourceId)!.isPreferredInviteLinkAccount) ||
          this.sourceAccess.scoreSource({ ...right, permissions: right }, 'INVITE_LINKS') -
          this.sourceAccess.scoreSource({ ...left, permissions: left }, 'INVITE_LINKS') ||
          left.sourceId.localeCompare(right.sourceId),
        )[0]?.sourceId;
      const account = accountById.get(accountId ?? fallback ?? '');
      if (!account?.telegramUserId)
        throw new BadRequestException('Select a connected Telegram account that manages invite links for each channel');
      return { ...item, ordinal, telegramChatId, accountId: account.id, telegramUserId: account.telegramUserId, dueAt: now, updatedAt: now };
    });
  }
}

async function findInviteOperation(db: Prisma.TransactionClient, scope: OperationScope, id: string) {
  const row = await db.telegramInviteLinkOperation.findFirst({ where: { ...scope, id }, include: inviteOperationInclude });
  if (!row) throw new NotFoundException('Invite link operation not found');
  return row;
}

async function pruneInviteHistory(tx: Prisma.TransactionClient, scope: OperationScope, now: Date) {
  const terminal: Prisma.TelegramInviteLinkOperationWhereInput = {
    ...scope,
    stages: { none: { phase: { in: [...INVITE_OPERATION_ACTIVE, 'UNKNOWN'] } } },
  };
  const stale = await tx.telegramInviteLinkOperation.findMany({
    where: terminal,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: IMPORT_OPERATION_HISTORY_LIMIT,
    take: IMPORT_OPERATION_HISTORY_LIMIT,
    select: { id: true, createdAt: true },
  });
  const prunable = stale.filter((row) => row.createdAt < telegramImportPruneBefore(now));
  if (prunable.length) await tx.telegramInviteLinkOperation.deleteMany({
    where: { ...terminal, id: { in: prunable.map((row) => row.id) } },
  });
}
