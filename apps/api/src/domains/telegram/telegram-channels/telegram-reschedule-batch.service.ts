import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import {
  readTelegramImportClock,
  telegramImportPruneBefore,
  validateTelegramImportCommand,
} from './telegram-import-operation-time';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { ordinaryScheduledPostWhere } from './telegram-managed-post-rescheduler-repair';
import { batchRescheduleReadModels } from './telegram-reschedule-batch-store';
import { TelegramRescheduleBatchWorker } from './telegram-reschedule-batch-worker.service';

type Scope = { workspaceId: string; actorUserId: string; channelId: string };
@Injectable()
export class TelegramRescheduleBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: TelegramChannelsSupportService,
    private readonly worker: TelegramRescheduleBatchWorker,
  ) {}
  private async scope(actorUserId: string, channelId: string): Promise<Scope> {
    return {
      workspaceId: await this.support.workspace(actorUserId),
      actorUserId,
      channelId,
    };
  }
  private async membership(tx: Prisma.TransactionClient, scope: Scope) {
    const [member] = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM "WorkspaceMember" WHERE "workspaceId" = ${scope.workspaceId} AND "userId" = ${scope.actorUserId} FOR SHARE`;
    if (!member) throw new ForbiddenException('Workspace access denied');
  }
  async admit(actorUserId: string, channelId: string, rawCommandId: string) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'Local runtime cannot admit remote rescheduling',
      );
    const scope = await this.scope(actorUserId, channelId);
    const clientCommandId = rawCommandId.toLowerCase();
    const batch = await this.prisma
      .$transaction(async (tx) => {
        await acquirePostgresTransactionLock(
          tx,
          `telegram-batch-reschedule-command:${JSON.stringify([scope.workspaceId, actorUserId, clientCommandId])}`,
        );
        await this.membership(tx, scope);
        const previous =
          await tx.telegramManagedPostRescheduleBatchOperation.findUnique({
            where: {
              workspaceId_actorUserId_clientCommandId: {
                workspaceId: scope.workspaceId,
                actorUserId,
                clientCommandId,
              },
            },
          });
        if (previous) {
          if (previous.channelId !== channelId)
            throw new ConflictException(
              'Command already identifies another channel',
            );
          return previous;
        }
        await acquirePostgresTransactionLock(
          tx,
          `telegram-batch-reschedule-channel:${JSON.stringify([scope.workspaceId, channelId])}`,
        );
        const now = await readTelegramImportClock(tx);
        validateTelegramImportCommand(
          clientCommandId,
          now,
          'TELEGRAM_RESCHEDULE_BATCH',
        );
        const existing =
          await tx.telegramManagedPostRescheduleBatchOperation.findFirst({
            where: {
              workspaceId: scope.workspaceId,
              channelId,
              status: { in: ['PENDING', 'RUNNING'] },
            },
            select: { id: true },
          });
        if (existing)
          throw new ConflictException(
            'This channel already has an active reschedule batch',
          );
        const channel = await tx.telegramChannel.findFirst({
          where: {
            id: channelId,
            workspaceId: scope.workspaceId,
            isActive: true,
            archivedAt: null,
          },
          select: { telegramChatId: true },
        });
        if (!channel) throw new NotFoundException('Channel not found');
        const posts = await tx.telegramManagedPost.findMany({
          where: ordinaryScheduledPostWhere(scope.workspaceId, channelId),
          orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            title: true,
            updatedAt: true,
            scheduledAt: true,
            scheduleMode: true,
            sourceId: true,
            sourceType: true,
            telegramScheduledMessageIds: true,
            nativeTelegramChatId: true,
            nativeTelegramUserId: true,
          },
        });
        const sourceIds = [
          ...new Set(
            posts
              .filter(
                (post) =>
                  post.scheduleMode === 'TELEGRAM_NATIVE' && post.sourceId,
              )
              .map((post) => post.sourceId!),
          ),
        ];
        const accounts = sourceIds.length
          ? await tx.telegramUserAccountIntegration.findMany({
              where: {
                workspaceId: scope.workspaceId,
                id: { in: sourceIds },
                isActive: true,
                status: 'connected',
              },
              select: { id: true, telegramUserId: true },
            })
          : [];
        const senderById = new Map(
          accounts
            .filter(
              (account) =>
                account.telegramUserId &&
                /^[1-9]\d*$/.test(account.telegramUserId),
            )
            .map((account) => [account.id, account.telegramUserId]),
        );
        const created =
          await tx.telegramManagedPostRescheduleBatchOperation.create({
            data: {
              ...scope,
              clientCommandId,
              telegramChatId: channel.telegramChatId,
              total: posts.length,
              status: posts.length ? 'PENDING' : 'SUCCESS',
              dueAt: posts.length ? now : null,
              createdAt: now,
              updatedAt: now,
            },
          });
        for (let index = 0; index < posts.length; index += 500) {
          await tx.telegramManagedPostRescheduleBatchItem.createMany({
            data: posts.slice(index, index + 500).map((post, offset) => ({
              operationId: created.id,
              position: index + offset,
              postId: post.id,
              title: post.title,
              expectedRevision: post.updatedAt,
              originalScheduledAt: post.scheduledAt,
              scheduleMode: post.scheduleMode,
              sourceId: post.sourceId,
              oldMessageIds: post.telegramScheduledMessageIds,
              telegramUserId:
                post.sourceType === 'MTPROTO' &&
                post.sourceId &&
                channel.telegramChatId &&
                normalizeTelegramChannelId(channel.telegramChatId) &&
                (!post.nativeTelegramChatId ||
                  normalizeTelegramChannelId(post.nativeTelegramChatId) ===
                    normalizeTelegramChannelId(channel.telegramChatId ?? '')) &&
                (!post.nativeTelegramUserId ||
                  post.nativeTelegramUserId === senderById.get(post.sourceId))
                  ? (senderById.get(post.sourceId) ?? null)
                  : null,
            })),
          });
        }
        const expired =
          await tx.telegramManagedPostRescheduleBatchOperation.findMany({
            where: {
              ...scope,
              status: { in: ['SUCCESS', 'FAILED', 'PARTIAL', 'CANCELLED'] },
              createdAt: { lt: telegramImportPruneBefore(now) },
              items: { none: { status: 'UNKNOWN' } },
            },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
            take: 100,
          });
        if (expired.length)
          await tx.telegramManagedPostRescheduleBatchOperation.deleteMany({
            where: { id: { in: expired.map((row) => row.id) } },
          });
        return created;
      })
      .catch((error) => {
        if (!(error instanceof HttpException)) this.worker.wake();
        throw error;
      });
    this.worker.wake();
    return (await batchRescheduleReadModels(this.prisma, [batch], true))[0];
  }
  private async find(
    db: Prisma.TransactionClient,
    scope: Scope,
    operationId: string,
  ) {
    const row = await db.telegramManagedPostRescheduleBatchOperation.findFirst({
      where: { ...scope, id: operationId },
    });
    if (!row) throw new NotFoundException('Reschedule batch not found');
    return row;
  }
  async list(actor: string, channelId: string) {
    const scope = await this.scope(actor, channelId);
    const active =
      await this.prisma.telegramManagedPostRescheduleBatchOperation.findMany({
        where: { ...scope, status: { in: ['PENDING', 'RUNNING'] } },
        take: 20,
        orderBy: { createdAt: 'desc' },
      });
    const history =
      active.length < 20
        ? await this.prisma.telegramManagedPostRescheduleBatchOperation.findMany(
            {
              where: { ...scope, id: { notIn: active.map((row) => row.id) } },
              take: 20 - active.length,
              orderBy: { createdAt: 'desc' },
            },
          )
        : [];
    return batchRescheduleReadModels(this.prisma, [...active, ...history]);
  }
  async detail(actor: string, channelId: string, id: string, offset = 0) {
    const row = await this.find(
      this.prisma,
      await this.scope(actor, channelId),
      id,
    );
    return (
      await batchRescheduleReadModels(this.prisma, [row], true, offset)
    )[0];
  }
  async cancel(actor: string, channelId: string, id: string) {
    const scope = await this.scope(actor, channelId);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.membership(tx, scope);
      await this.find(tx, scope, id);
      const now = await readTelegramImportClock(tx);
      const changed =
        await tx.telegramManagedPostRescheduleBatchOperation.updateMany({
          where: {
            ...scope,
            id,
            status: 'PENDING',
            items: { every: { status: 'PENDING' } },
          },
          data: {
            status: 'CANCELLED',
            dueAt: null,
            claimToken: null,
            updatedAt: now,
          },
        });
      if (changed.count)
        await tx.telegramManagedPostRescheduleBatchItem.updateMany({
          where: { operationId: id, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
      return this.find(tx, scope, id);
    });
    this.worker.wake();
    return (await batchRescheduleReadModels(this.prisma, [row], true))[0];
  }
}
