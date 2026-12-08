import { verifyPlacementDraftSchedule } from './telegram-ad-sales-placement-draft-schedule-effect';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type TelegramAdSaleStatus } from '@prisma/client';
import {
  type TelegramAdSalePlacementDraftScheduleOperation,
  type TelegramAdSalePlacementDraftScheduleRequest,
} from '@telegram-system/shared';
import { isISO8601, isUUID } from 'class-validator';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramManagedPostMediaStorageService } from '../telegram-channels/telegram-managed-post-media-storage.service';
import { managedPostSendPayloadHash } from '../telegram-channels/telegram-managed-post-send-journal.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { isAdSalePlacementWriteConflict } from './telegram-ad-single-placement-publication';

import { advanceDraftScheduleSaleVersion } from './telegram-ad-sale-placement-draft-schedule-guard';
import { normalizePlacementDraftSchedule } from './telegram-ad-sales-placement-draft-schedule-payload';

const activePhases = ['DRAFT', 'SCHEDULE', 'VERIFY'] as const;
const editableSaleStatuses: TelegramAdSaleStatus[] = [
  'RESERVED',
  'CONFIRMED',
  'IN_PROGRESS',
];

const receiptSelect = {
  id: true,
  clientCommandId: true,
  telegramAdSaleId: true,
  telegramAdSalePlacementId: true,
  telegramChannelId: true,
  bookedAt: true,
  expectedUpdatedAt: true,
  requestHash: true,
  phase: true,
  managedPostId: true,
  attachedPlacementUpdatedAt: true,
  resultPlacementUpdatedAt: true,
  resultPostUpdatedAt: true,
  attempts: true,
  errorCode: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.TelegramAdSalePlacementDraftScheduleOperationSelect;
type Receipt = Prisma.TelegramAdSalePlacementDraftScheduleOperationGetPayload<{
  select: typeof receiptSelect;
}>;

function view(row: Receipt): TelegramAdSalePlacementDraftScheduleOperation {
  return {
    id: row.id,
    clientCommandId: row.clientCommandId,
    saleId: row.telegramAdSaleId,
    placementId: row.telegramAdSalePlacementId,
    channelId: row.telegramChannelId,
    bookedAt: row.bookedAt.toISOString(),
    expectedUpdatedAt: row.expectedUpdatedAt.toISOString(),
    status: row.phase,
    managedPostId: row.managedPostId,
    attachedPlacementUpdatedAt:
      row.attachedPlacementUpdatedAt?.toISOString() ?? null,
    resultPlacementUpdatedAt:
      row.resultPlacementUpdatedAt?.toISOString() ?? null,
    resultPostUpdatedAt: row.resultPostUpdatedAt?.toISOString() ?? null,
    attempts: row.attempts,
    errorCode: row.errorCode,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function instant(value: string) {
  if (
    typeof value !== 'string' ||
    !/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ||
    !isISO8601(value, { strict: true, strictSeparator: true })
  )
    throw new BadRequestException(
      'An exact timestamp with a timezone is required.',
    );
  const result = new Date(value);
  if (!Number.isFinite(result.getTime()))
    throw new BadRequestException(
      'An exact timestamp with a timezone is required.',
    );
  return result;
}

function commandId(value: string) {
  if (typeof value !== 'string' || !isUUID(value, '4'))
    throw new BadRequestException('A UUIDv4 placement command ID is required.');
  return value.toLowerCase();
}

function identityMiss(): NotFoundException {
  return new NotFoundException(
    'Placement draft and schedule operation not found.',
  );
}

@Injectable()
export class TelegramAdSalesPlacementDraftScheduleAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly httpAccess: TelegramAdSalesHttpAuthorizationService,
    private readonly mediaStorage: TelegramManagedPostMediaStorageService,
  ) {}

  async get(
    userId: string,
    saleId: string,
    placementId: string,
    clientCommandId: string,
  ) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const key = {
      workspaceId,
      actorUserId: userId,
      clientCommandId: commandId(clientCommandId),
    };
    const row = await this.prisma.$transaction(async (tx) => {
      await this.authorization.requireInTransaction(tx, userId, workspaceId, [
        'adSales.sales.view',
      ]);
      return this.find(tx, key);
    });
    if (
      !row ||
      row.telegramAdSaleId !== saleId ||
      row.telegramAdSalePlacementId !== placementId
    )
      throw identityMiss();
    return view(row);
  }

  async check(
    userId: string,
    saleId: string,
    placementId: string,
    clientCommandId: string,
  ) {
    const current = await this.get(
      userId,
      saleId,
      placementId,
      clientCommandId,
    );
    if (current.status !== 'VERIFY') return current;
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const operation =
      await this.prisma.telegramAdSalePlacementDraftScheduleOperation.findUnique(
        {
          where: {
            id: current.id,
            workspaceId,
            actorUserId: userId,
            telegramAdSaleId: saleId,
            telegramAdSalePlacementId: placementId,
          },
        },
      );
    if (!operation) throw identityMiss();
    await verifyPlacementDraftSchedule(
      this.prisma,
      operation,
      this.httpAccess.placementEditFence(userId, saleId, placementId),
    );
    return this.get(userId, saleId, placementId, clientCommandId);
  }

  async admit(
    userId: string,
    saleId: string,
    placementId: string,
    request: TelegramAdSalePlacementDraftScheduleRequest,
  ): Promise<TelegramAdSalePlacementDraftScheduleOperation> {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const key = {
      workspaceId,
      actorUserId: userId,
      clientCommandId: commandId(request.clientCommandId),
    };
    const expectedUpdatedAt = instant(request.expectedUpdatedAt);
    const bookedAt = instant(request.expectedBookedAt);
    const channelId = request.expectedChannelId;
    if (typeof channelId !== 'string' || !channelId)
      throw new BadRequestException('The expected channel is required.');
    const draft = normalizePlacementDraftSchedule(
      request.draft,
      this.mediaStorage,
    );
    const requestHash = managedPostSendPayloadHash({
      version: 1,
      saleId,
      placementId,
      expectedUpdatedAt,
      bookedAt,
      channelId,
      draft,
    });
    const exact = (row: Receipt) => {
      if (
        row.requestHash !== requestHash ||
        row.telegramAdSaleId !== saleId ||
        row.telegramAdSalePlacementId !== placementId
      )
        throw new ConflictException(
          'This command already identifies a different placement draft.',
        );
      return view(row);
    };

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialize exact command replays before the placement NOWAIT lock.
        // Another UUID still competes through the placement and partial unique index.
        const lockKey = JSON.stringify([
          'ad-placement-draft-schedule',
          workspaceId,
          userId,
          key.clientCommandId,
        ]);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
        const prior = await this.find(tx, key);
        if (prior) {
          await this.authorization.requireInTransaction(
            tx,
            userId,
            workspaceId,
            ['adSales.sales.view'],
          );
          return exact(prior);
        }
        await this.httpAccess.placementEditFence(
          userId,
          saleId,
          placementId,
        )(tx, workspaceId);
        // Touch the sale revision for new admissions. A concurrent destructive
        // Serializable transaction must see this admission or fail serialization.
        const [saleRevision] = await tx.$queryRaw<{ updatedAt: Date }[]>`
          SELECT "updatedAt" FROM "TelegramAdSale"
          WHERE id=${saleId} AND "workspaceId"=${workspaceId}
          FOR NO KEY UPDATE NOWAIT
        `;
        if (!saleRevision) throw identityMiss();
        const placement = await tx.telegramAdSalePlacement.findFirst({
          where: {
            id: placementId,
            workspaceId,
            telegramAdSaleId: saleId,
            telegramChannelId: channelId,
            scheduledAt: bookedAt,
            updatedAt: expectedUpdatedAt,
            status: 'RESERVED',
            managedPostId: null,
            attachmentIdempotencyKey: null,
            telegramPostId: null,
            scheduledManagedAt: null,
            publishedAt: null,
            plannedDeleteAt: null,
            deletedAt: null,
            completedAt: null,
            lastDeletionAttemptAt: null,
            lastDeletionError: null,
            sale: { workspaceId, status: { in: editableSaleStatuses } },
          },
          select: {
            timezone: true,
            telegramAdProductId: true,
            topDurationMinutesSnapshot: true,
            feedDurationHoursSnapshot: true,
            deleteAfterHoursSnapshot: true,
            isPermanentSnapshot: true,
            sale: {
              select: {
                title: true,
                advertiserName: true,
                assignedMemberId: true,
              },
            },
          },
        });
        if (!placement)
          throw new ConflictException(
            'The reserved placement has changed. Reload the deal.',
          );
        const channels = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "TelegramChannel"
          WHERE id=${channelId} AND "workspaceId"=${workspaceId} AND "isActive"=true
          FOR SHARE NOWAIT
        `;
        if (!channels.length)
          throw new ConflictException(
            'The booked Telegram channel is no longer active.',
          );
        const competingCheckout =
          await tx.telegramAdSaleCheckoutOperation.findUnique({
            where: {
              workspaceId_telegramAdSaleId: {
                workspaceId,
                telegramAdSaleId: saleId,
              },
            },
            select: {
              stages: {
                where: {
                  telegramAdSalePlacementId: placementId,
                  phase: { in: [...activePhases] },
                },
                select: { id: true },
                take: 1,
              },
            },
          });
        if (competingCheckout?.stages.length)
          throw new ConflictException(
            'Checkout is already processing this placement.',
          );

        const { sale, ...format } = placement;
        const actor = await tx.workspaceMember.findUniqueOrThrow({
          where: { workspaceId_userId: { workspaceId, userId } },
          select: { id: true, role: true },
        });
        const assignedMemberId =
          draft.assignedMemberId ?? sale.assignedMemberId ?? actor.id;
        if (assignedMemberId !== actor.id) {
          if (actor.role !== 'owner' && actor.role !== 'admin')
            throw new ForbiddenException(
              'Workspace members can only assign posts to themselves.',
            );
          const members = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "WorkspaceMember" WHERE id=${assignedMemberId}
              AND "workspaceId"=${workspaceId} FOR KEY SHARE NOWAIT
          `;
          if (!members.length)
            throw new NotFoundException('Workspace member not found.');
        }
        const [clock] = await tx.$queryRaw<
          { now: Date }[]
        >`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`;
        if (!clock || bookedAt <= clock.now)
          throw new ConflictException(
            'The placement booking has already elapsed.',
          );
        const row =
          await tx.telegramAdSalePlacementDraftScheduleOperation.create({
            data: {
              ...key,
              ...format,
              requestHash,
              expectedUpdatedAt,
              bookedAt,
              telegramAdSaleId: saleId,
              telegramAdSalePlacementId: placementId,
              telegramChannelId: channelId,
              draft: {
                ...draft,
                title:
                  draft.title ??
                  `[AD] ${sale.title?.trim() || sale.advertiserName} / ${saleId}`,
                assignedMemberId,
              },
              dueAt: clock.now,
              createdAt: clock.now,
              updatedAt: clock.now,
            },
            select: receiptSelect,
          });
        await advanceDraftScheduleSaleVersion(tx, workspaceId, saleId);
        return view(row);
      });
    } catch (error) {
      // Read back separately after a connection loss at COMMIT. Recheck
      // current view permission before returning any recovered receipt.
      const prior = await this.find(this.prisma, key);
      if (prior) {
        await this.prisma.$transaction(async (tx) => {
          await this.authorization.requireInTransaction(
            tx,
            userId,
            workspaceId,
            ['adSales.sales.view'],
          );
        });
        return exact(prior);
      }
      if (
        isAdSalePlacementWriteConflict(error) ||
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002')
      )
        throw new ConflictException(
          'Another operation changed or reserved this placement.',
        );
      throw error;
    }
  }

  private find(
    tx: Prisma.TransactionClient,
    scope: {
      workspaceId: string;
      actorUserId: string;
      clientCommandId: string;
    },
  ) {
    return tx.telegramAdSalePlacementDraftScheduleOperation.findFirst({
      where: { ...scope, replacementForNativeRescheduleId: null },
      select: receiptSelect,
    });
  }
}
