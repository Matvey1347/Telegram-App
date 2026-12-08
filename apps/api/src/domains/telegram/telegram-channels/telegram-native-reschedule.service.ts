import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { TelegramNativeRescheduleCommand } from '@telegram-system/shared';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import {
  readTelegramImportClock,
  telegramImportPruneBefore,
  validateTelegramImportCommand,
} from './telegram-import-operation-time';
import { requireUnrelatedPromotionPost } from './telegram-managed-post-ownership';
import { parseRescheduleInstant } from './telegram-local-reschedule.service';
import { validNativeObservationIds } from './telegram-managed-post-native-observation-lock';
import {
  nativeRescheduleOperation,
  assertUniqueNativeScheduleIdentity,
  NATIVE_RESCHEDULE_UNRESOLVED,
  ordinaryNativeRescheduleWhere,
} from './telegram-native-reschedule-store';
import type {
  NativePlacementAdmissionBinding,
  NativePromotionAdmissionBinding,
} from './telegram-native-reschedule-owner';
import type { AdPlacementRescheduleOwner } from './telegram-managed-post-rescheduler-repair';
import { TelegramNativeRescheduleWorker } from './telegram-native-reschedule-worker.service';

type Scope = {
  workspaceId: string;
  actorUserId: string;
  channelId: string;
  postId: string;
};

@Injectable()
export class TelegramNativeRescheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: TelegramChannelsSupportService,
    private readonly worker: TelegramNativeRescheduleWorker,
  ) {}

  private async scope(
    actorUserId: string,
    channelId: string,
    postId: string,
  ): Promise<Scope> {
    return {
      workspaceId: await this.support.workspace(actorUserId),
      actorUserId,
      channelId,
      postId,
    };
  }

  private async membership(tx: Prisma.TransactionClient, scope: Scope) {
    const [member] = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM "WorkspaceMember"
      WHERE "workspaceId" = ${scope.workspaceId} AND "userId" = ${scope.actorUserId} FOR SHARE`;
    if (!member)
      throw new ForbiddenException('Access denied for this workspace.');
  }

  async admit(
    actorUserId: string,
    channelId: string,
    postId: string,
    command: TelegramNativeRescheduleCommand,
    binding?: NativePlacementAdmissionBinding,
  ) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local Telegram runtime cannot admit remote rescheduling.',
      );
    const scope = await this.scope(actorUserId, channelId, postId);
    const row = await this.prisma
      .$transaction((tx) =>
        this.admitInTransaction(tx, scope, command, binding),
      )
      .catch((error) => {
        if (!(error instanceof HttpException)) this.worker.wake();
        throw error;
      });
    this.worker.wake();
    return nativeRescheduleOperation(row);
  }

  /** The promotion admission owns the surrounding transaction and wakes only after commit. */
  async admitInTransaction(
    tx: Prisma.TransactionClient,
    scope: Scope,
    command: TelegramNativeRescheduleCommand,
    binding?: NativePlacementAdmissionBinding | NativePromotionAdmissionBinding,
  ) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local Telegram runtime cannot admit remote rescheduling.',
      );
    const { actorUserId, channelId, postId } = scope;
    const adBinding = binding && 'adSaleId' in binding ? binding : undefined;
    const promotionBinding =
      binding && 'vpOperationId' in binding ? binding : undefined;
    const clientCommandId = command.clientCommandId.toLowerCase();
    const originalScheduledAt = parseRescheduleInstant(
      command.originalScheduledAt,
    );
    const scheduledAt = parseRescheduleInstant(command.scheduledAt);
    const expectedRevision = parseRescheduleInstant(command.expectedRevision);
    if (+originalScheduledAt === +scheduledAt)
      throw new BadRequestException('Choose a different publication time.');
    await acquirePostgresTransactionLock(
      tx,
      `telegram-native-reschedule-command:${JSON.stringify([scope.workspaceId, actorUserId, clientCommandId])}`,
    );
    await this.membership(tx, scope);
    const prior =
      await tx.telegramManagedPostNativeRescheduleOperation.findUnique({
        where: {
          workspaceId_actorUserId_clientCommandId: {
            workspaceId: scope.workspaceId,
            actorUserId,
            clientCommandId,
          },
        },
      });
    if (prior) {
      if (
        prior.postId !== postId ||
        prior.channelId !== channelId ||
        +prior.originalScheduledAt !== +originalScheduledAt ||
        +prior.scheduledAt !== +scheduledAt ||
        +prior.expectedRevision !== +expectedRevision ||
        prior.adSaleId !== (adBinding?.adSaleId ?? null) ||
        prior.adSalePlacementId !== (adBinding?.adSalePlacementId ?? null) ||
        prior.vpOperationId !== (promotionBinding?.vpOperationId ?? null) ||
        prior.vpPublicationId !== (promotionBinding?.vpPublicationId ?? null) ||
        (adBinding &&
          (+prior.expectedPlacementRevision! !==
            +adBinding.expectedPlacementRevision ||
            +prior.originalPlacementScheduledAt! !==
              +adBinding.originalPlacementScheduledAt))
      )
        throw new ConflictException(
          'This command already identifies a different reschedule.',
        );
      return prior;
    }
    await acquirePostgresTransactionLock(
      tx,
      `telegram-native-reschedule-post:${JSON.stringify([scope.workspaceId, postId])}`,
    );
    const now = await readTelegramImportClock(tx);
    validateTelegramImportCommand(
      clientCommandId,
      now,
      'TELEGRAM_NATIVE_RESCHEDULE',
    );
    if (originalScheduledAt <= now || scheduledAt <= now)
      throw new BadRequestException(
        'Both the original and new publication times must be in the future.',
      );
    const unresolved =
      await tx.telegramManagedPostNativeRescheduleOperation.findFirst({
        where: {
          workspaceId: scope.workspaceId,
          postId,
          status: { in: [...NATIVE_RESCHEDULE_UNRESOLVED] },
        },
        select: { id: true },
      });
    if (unresolved)
      throw new ConflictException('A reschedule already awaits confirmation.');
    const uncertainBatch =
      await tx.telegramManagedPostRescheduleBatchItem.findFirst({
        where: {
          postId,
          status: 'UNKNOWN',
          operation: { workspaceId: scope.workspaceId, channelId },
        },
        select: { id: true },
      });
    if (uncertainBatch)
      throw new ConflictException(
        'An earlier reschedule still awaits confirmation.',
      );
    if (!promotionBinding)
      await requireUnrelatedPromotionPost(tx, scope.workspaceId, postId);
    else {
      const group = await tx.crossPromotionNativeRescheduleOperation.findFirst({
        where: {
          id: promotionBinding.vpOperationId,
          workspaceId: scope.workspaceId,
          actorUserId,
        },
        select: { id: true },
      });
      if (!group)
        throw new ConflictException(
          'Promotion reschedule admission is unavailable.',
        );
    }
    const post = await tx.telegramManagedPost.findFirst({
      where: {
        ...ordinaryNativeRescheduleWhere(
          scope.workspaceId,
          channelId,
          postId,
          adBinding,
        ),
        scheduledAt: originalScheduledAt,
        updatedAt: expectedRevision,
        deliveryClaimOwner: null,
      },
      select: {
        sourceId: true,
        nativeTelegramChatId: true,
        nativeTelegramUserId: true,
        telegramScheduledMessageIds: true,
      },
    });
    if (
      !post?.sourceId ||
      !validNativeObservationIds(post.telegramScheduledMessageIds)
    )
      throw new ConflictException(
        'The original native schedule changed or needs reconciliation.',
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
    const source = await tx.telegramUserAccountIntegration.findFirst({
      where: {
        id: post.sourceId,
        workspaceId: scope.workspaceId,
        isActive: true,
        status: 'connected',
      },
      select: { telegramUserId: true },
    });
    if (
      !channel?.telegramChatId ||
      !normalizeTelegramChannelId(channel.telegramChatId) ||
      !source?.telegramUserId ||
      !/^[1-9]\d*$/.test(source.telegramUserId) ||
      (post.nativeTelegramChatId &&
        normalizeTelegramChannelId(post.nativeTelegramChatId) !==
          normalizeTelegramChannelId(channel.telegramChatId)) ||
      (post.nativeTelegramUserId &&
        post.nativeTelegramUserId !== source.telegramUserId)
    )
      throw new ConflictException(
        'The original Telegram sender and destination must be verified before rescheduling.',
      );
    await assertUniqueNativeScheduleIdentity(tx, {
      ...scope,
      telegramChatId: channel.telegramChatId,
      oldMessageIds: post.telegramScheduledMessageIds,
    });
    const placement = adBinding
      ? {
          adSaleId: adBinding.adSaleId,
          adSalePlacementId: adBinding.adSalePlacementId,
          expectedPlacementRevision: adBinding.expectedPlacementRevision,
          originalPlacementScheduledAt: adBinding.originalPlacementScheduledAt,
          ...(await adBinding.prepare(tx, {
            ...scope,
            originalScheduledAt,
            scheduledAt,
            expectedRevision,
            sourceId: post.sourceId,
            telegramChatId: channel.telegramChatId,
            telegramUserId: source.telegramUserId,
            oldMessageIds: post.telegramScheduledMessageIds,
          })),
        }
      : {};
    const accepted =
      await tx.telegramManagedPostNativeRescheduleOperation.create({
        data: {
          ...scope,
          ...placement,
          ...promotionBinding,
          clientCommandId,
          originalScheduledAt,
          scheduledAt,
          expectedRevision,
          sourceId: post.sourceId,
          telegramChatId: channel.telegramChatId,
          telegramUserId: source.telegramUserId,
          oldMessageIds: post.telegramScheduledMessageIds,
          dueAt: now,
          acceptedAt: now,
          updatedAt: now,
        },
      });
    if (promotionBinding) return accepted;
    const expired =
      await tx.telegramManagedPostNativeRescheduleOperation.findMany({
        where: {
          workspaceId: scope.workspaceId,
          actorUserId,
          status: { in: ['SUCCESS', 'FAILED', 'CANCELLED'] },
          vpOperationId: null,
          acceptedAt: { lt: telegramImportPruneBefore(now) },
        },
        select: { id: true },
        orderBy: { acceptedAt: 'asc' },
        take: 100,
      });
    if (expired.length)
      await tx.telegramManagedPostNativeRescheduleOperation.deleteMany({
        where: { id: { in: expired.map((item) => item.id) } },
      });
    return accepted;
  }

  wake() {
    this.worker.wake();
  }

  private async find(
    db: Prisma.TransactionClient,
    scope: Scope,
    clientCommandId: string,
    owner?: AdPlacementRescheduleOwner,
  ) {
    const row = await db.telegramManagedPostNativeRescheduleOperation.findFirst(
      {
        where: {
          ...scope,
          vpOperationId: null,
          adSaleId: owner?.adSaleId ?? null,
          adSalePlacementId: owner?.adSalePlacementId ?? null,
          OR: [
            { id: clientCommandId },
            { clientCommandId: clientCommandId.toLowerCase() },
          ],
        },
      },
    );
    if (!row) throw new NotFoundException('Reschedule operation not found');
    return row;
  }

  async detail(
    userId: string,
    channelId: string,
    postId: string,
    clientCommandId: string,
    owner?: AdPlacementRescheduleOwner,
  ) {
    return nativeRescheduleOperation(
      await this.find(
        this.prisma,
        await this.scope(userId, channelId, postId),
        clientCommandId,
        owner,
      ),
    );
  }

  async list(
    userId: string,
    channelId: string,
    postId: string,
    owner?: AdPlacementRescheduleOwner,
  ) {
    const scope = await this.scope(userId, channelId, postId);
    const ownerScope = {
      ...scope,
      vpOperationId: null,
      adSaleId: owner?.adSaleId ?? null,
      adSalePlacementId: owner?.adSalePlacementId ?? null,
    };
    return this.listOperations(ownerScope);
  }

  private async listOperations(
    ownerScope: Prisma.TelegramManagedPostNativeRescheduleOperationWhereInput,
  ) {
    const active =
      await this.prisma.telegramManagedPostNativeRescheduleOperation.findMany({
        where: {
          ...ownerScope,
          status: { in: [...NATIVE_RESCHEDULE_UNRESOLVED] },
        },
        take: 20,
        orderBy: { acceptedAt: 'desc' },
      });
    const history =
      active.length < 20
        ? await this.prisma.telegramManagedPostNativeRescheduleOperation.findMany(
            {
              where: {
                ...ownerScope,
                id: { notIn: active.map((row) => row.id) },
              },
              orderBy: { acceptedAt: 'desc' },
              take: 20 - active.length,
            },
          )
        : [];
    return [...active, ...history].map(nativeRescheduleOperation);
  }

  private async adSaleScope(userId: string, saleId: string) {
    return {
      workspaceId: await this.support.workspace(userId),
      actorUserId: userId,
      adSaleId: saleId,
    };
  }

  async listAdSale(userId: string, saleId: string) {
    return this.listOperations(await this.adSaleScope(userId, saleId));
  }

  private async findAdSale(
    tx: Prisma.TransactionClient,
    scope: Awaited<ReturnType<TelegramNativeRescheduleService['adSaleScope']>>,
    commandId: string,
  ) {
    const row = await tx.telegramManagedPostNativeRescheduleOperation.findFirst(
      {
        where: {
          ...scope,
          OR: [{ id: commandId }, { clientCommandId: commandId.toLowerCase() }],
        },
      },
    );
    if (!row) throw new NotFoundException('Reschedule operation not found');
    return row;
  }

  async detailAdSale(userId: string, saleId: string, commandId: string) {
    return nativeRescheduleOperation(
      await this.findAdSale(
        this.prisma,
        await this.adSaleScope(userId, saleId),
        commandId,
      ),
    );
  }

  async cancelAdSale(userId: string, saleId: string, commandId: string) {
    const scope = await this.adSaleScope(userId, saleId);
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await this.findAdSale(tx, scope, commandId);
      await this.membership(tx, {
        ...scope,
        channelId: current.channelId,
        postId: current.postId,
      });
      await tx.telegramManagedPostNativeRescheduleOperation.updateMany({
        where: { ...scope, id: current.id, status: 'PENDING', attempts: 0 },
        data: {
          status: 'CANCELLED',
          dueAt: null,
          claimToken: null,
          updatedAt: await readTelegramImportClock(tx),
        },
      });
      return this.findAdSale(tx, scope, commandId);
    });
    this.worker.wake();
    return nativeRescheduleOperation(row);
  }

  async cancel(
    userId: string,
    channelId: string,
    postId: string,
    clientCommandId: string,
    owner?: AdPlacementRescheduleOwner,
  ) {
    const scope = await this.scope(userId, channelId, postId);
    const result = await this.prisma.$transaction(async (tx) => {
      await this.membership(tx, scope);
      const row = await this.find(tx, scope, clientCommandId, owner);
      const now = await readTelegramImportClock(tx);
      await tx.telegramManagedPostNativeRescheduleOperation.updateMany({
        where: { ...scope, id: row.id, status: 'PENDING', attempts: 0 },
        data: {
          status: 'CANCELLED',
          dueAt: null,
          claimToken: null,
          updatedAt: now,
        },
      });
      return this.find(tx, scope, clientCommandId, owner);
    });
    this.worker.wake();
    return nativeRescheduleOperation(result);
  }
}
