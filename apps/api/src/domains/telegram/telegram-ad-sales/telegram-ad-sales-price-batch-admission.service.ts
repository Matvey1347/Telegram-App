import { isAdSalePlacementWriteConflict } from './telegram-ad-single-placement-publication';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  hasWorkspacePermission,
  type TelegramAdSalePriceBatchOperation,
  type TelegramAdSalePriceBatchRequest,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { managedPostSendPayloadHash } from '../telegram-channels/telegram-managed-post-send-journal.service';
import { decimal } from './domain/decimal';
import { cancelPriceBatchOperation } from './telegram-ad-sales-price-batch.store';
import {
  priceBatchTargetHash,
  priceBatchSaleHash,
  priceBatchTargetHasExactPost,
  priceBatchTargetSelect,
} from './telegram-ad-sales-price-batch-target';

const rowInclude = {
  stages: { orderBy: { ordinal: 'asc' as const } },
} satisfies Prisma.TelegramAdSalePriceBatchOperationInclude;
type Row = Prisma.TelegramAdSalePriceBatchOperationGetPayload<{
  include: typeof rowInclude;
}>;
const missing = () => new NotFoundException('Price batch operation not found.');
const stale = () =>
  new ConflictException(
    'The deal or placement changed. Reload before editing prices.',
  );

function view(row: Row): TelegramAdSalePriceBatchOperation {
  const items = row.stages.map((stage) => ({
    placementId: stage.telegramAdSalePlacementId,
    channelId: stage.telegramChannelId,
    expectedUpdatedAt: stage.expectedUpdatedAt.toISOString(),
    agreedPrice: stage.agreedPrice,
    status:
      stage.phase === 'PENDING' && stage.owner
        ? ('RUNNING' as const)
        : stage.phase,
    resultUpdatedAt: stage.resultUpdatedAt?.toISOString() ?? null,
    errorCode: stage.errorCode,
  }));
  const active = items.some(
    (item) => item.status === 'PENDING' || item.status === 'RUNNING',
  );
  const completed = items.filter(
    (item) => !['PENDING', 'RUNNING'].includes(item.status),
  ).length;
  const successes = items.filter((item) => item.status === 'SUCCESS').length;
  const status = active
    ? completed || items.some((item) => item.status === 'RUNNING')
      ? 'RUNNING'
      : 'PENDING'
    : successes === items.length
      ? 'SUCCESS'
      : successes
        ? 'PARTIAL'
        : items.some((item) => item.status === 'FAILED')
          ? 'FAILED'
          : 'CANCELLED';
  return {
    id: row.id,
    saleId: row.telegramAdSaleId,
    clientCommandId: row.clientCommandId,
    status,
    expectedSaleUpdatedAt: row.expectedSaleUpdatedAt.toISOString(),
    currentSaleUpdatedAt: row.currentSaleUpdatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    total: items.length,
    completed,
    canCancel: active,
    items,
  };
}

function normalize(saleId: string, input: TelegramAdSalePriceBatchRequest) {
  const expectedSaleUpdatedAt = new Date(input.expectedSaleUpdatedAt);
  if (
    typeof input.clientCommandId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      input.clientCommandId,
    ) ||
    !Number.isFinite(expectedSaleUpdatedAt.getTime()) ||
    !Array.isArray(input.placements) ||
    input.placements.length < 2 ||
    input.placements.length > 100
  )
    throw new BadRequestException(
      'A price batch needs 2–100 placements and an exact deal version.',
    );
  const ids = new Set<string>();
  const placements = input.placements.map((item) => {
    const expectedUpdatedAt = new Date(item.expectedUpdatedAt);
    if (
      typeof item.placementId !== 'string' ||
      !item.placementId ||
      ids.has(item.placementId) ||
      !Number.isFinite(expectedUpdatedAt.getTime()) ||
      typeof item.agreedPrice !== 'number' ||
      !Number.isFinite(item.agreedPrice) ||
      item.agreedPrice < 0
    )
      throw new BadRequestException(
        'Duplicate placement or invalid price/version.',
      );
    ids.add(item.placementId);
    const price = decimal(item.agreedPrice);
    const agreedPrice = price.toFixed();
    if (
      price.decimalPlaces() > 30 ||
      agreedPrice.split('.')[0].length > 35 ||
      agreedPrice.length > 64
    )
      throw new BadRequestException(
        'Price is outside supported decimal precision.',
      );
    return { placementId: item.placementId, expectedUpdatedAt, agreedPrice };
  });
  return {
    expectedSaleUpdatedAt,
    placements,
    requestHash: managedPostSendPayloadHash({
      version: 1,
      saleId,
      expectedSaleUpdatedAt,
      placements,
    }),
  };
}

@Injectable()
export class TelegramAdSalesPriceBatchAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  private readOwned(
    workspaceId: string,
    userId: string,
    clientCommandId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
      await this.authorization.requireInTransaction(tx, userId, workspaceId, [
        'adSales.sales.view',
      ]);
      return tx.telegramAdSalePriceBatchOperation.findUnique({
        where: {
          workspaceId_actorUserId_clientCommandId: {
            workspaceId,
            actorUserId: userId,
            clientCommandId,
          },
        },
        include: rowInclude,
      });
    });
  }

  async admit(
    userId: string,
    saleId: string,
    input: TelegramAdSalePriceBatchRequest,
  ) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const normalized = normalize(saleId, input);
    const key = {
      workspaceId,
      actorUserId: userId,
      clientCommandId: input.clientCommandId.toLowerCase(),
    };
    const exact = (row: Row) => {
      if (
        row.telegramAdSaleId !== saleId ||
        row.requestHash !== normalized.requestHash
      )
        throw new ConflictException(
          'Command ID is already bound to a different price batch.',
        );
      return view(row);
    };
    const existing = await this.readOwned(
      workspaceId,
      userId,
      key.clientCommandId,
    );
    if (existing) return exact(existing);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
        const access = await this.authorization.requireInTransaction(
          tx,
          userId,
          workspaceId,
          ['adSales.sales.view'],
        );
        const ids = normalized.placements
          .map((item) => item.placementId)
          .sort();
        // Same placement-first lock order as the publisher. No remote work here.
        const locks = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id FROM "TelegramAdSalePlacement"
          WHERE "workspaceId"=${workspaceId} AND "telegramAdSaleId"=${saleId}
            AND id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE NOWAIT
        `);
        const [sale] = await tx.$queryRaw<
          Array<{ updatedAt: Date; assignedMemberId: string | null }>
        >`
          SELECT "updatedAt", "assignedMemberId" FROM "TelegramAdSale"
          WHERE id=${saleId} AND "workspaceId"=${workspaceId} FOR SHARE NOWAIT
        `;
        if (
          !sale ||
          locks.length !== ids.length ||
          (!hasWorkspacePermission(access, 'adSales.sales.editAny') &&
            !(
              hasWorkspacePermission(access, 'adSales.sales.editOwn') &&
              sale.assignedMemberId === access.memberId
            ))
        )
          throw new NotFoundException('Deal or placement not found.');
        if (
          sale.updatedAt.getTime() !==
          normalized.expectedSaleUpdatedAt.getTime()
        )
          throw stale();
        const saleSnapshot = await tx.telegramAdSale.findFirst({
          where: { id: saleId, workspaceId },
        });
        if (!saleSnapshot) throw stale();
        const activeSchedule =
          await tx.telegramAdSalePlacementDraftScheduleOperation.findFirst({
            where: {
              workspaceId,
              telegramAdSalePlacementId: { in: ids },
              phase: { in: ['DRAFT', 'SCHEDULE', 'VERIFY'] },
            },
            select: { id: true },
          });
        if (activeSchedule)
          throw new ConflictException(
            'Resolve the active placement schedule before editing its price.',
          );
        const targets = await tx.telegramAdSalePlacement.findMany({
          where: { workspaceId, telegramAdSaleId: saleId, id: { in: ids } },
          select: priceBatchTargetSelect,
        });
        const byId = new Map(targets.map((target) => [target.id, target]));
        const [clock] = await tx.$queryRaw<
          { now: Date }[]
        >`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`;
        const stages = normalized.placements.map((item, ordinal) => {
          const target = byId.get(item.placementId);
          if (
            !target ||
            target.updatedAt.getTime() !== item.expectedUpdatedAt.getTime() ||
            !priceBatchTargetHasExactPost(target) ||
            target.agreedPrice.equals(item.agreedPrice)
          )
            throw stale();
          return {
            ordinal,
            telegramAdSalePlacementId: target.id,
            telegramChannelId: target.telegramChannelId,
            expectedUpdatedAt: item.expectedUpdatedAt,
            targetSnapshotHash: priceBatchTargetHash(target),
            agreedPrice: item.agreedPrice,
            dueAt: clock.now,
          };
        });
        return tx.telegramAdSalePriceBatchOperation.create({
          data: {
            ...key,
            telegramAdSaleId: saleId,
            requestHash: normalized.requestHash,
            saleSnapshotHash: priceBatchSaleHash(saleSnapshot),
            expectedSaleUpdatedAt: normalized.expectedSaleUpdatedAt,
            currentSaleUpdatedAt: normalized.expectedSaleUpdatedAt,
            stages: { create: stages },
          },
          include: rowInclude,
        });
      });
      return exact(row);
    } catch (error) {
      const committed = await this.readOwned(
        workspaceId,
        userId,
        key.clientCommandId,
      );
      if (committed) return exact(committed);
      if (isAdSalePlacementWriteConflict(error)) throw stale();
      throw error;
    }
  }

  async get(userId: string, saleId: string, clientCommandId: string) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const row = await this.readOwned(
      workspaceId,
      userId,
      clientCommandId.toLowerCase(),
    );
    if (!row || row.telegramAdSaleId !== saleId) throw missing();
    return view(row);
  }

  async cancel(userId: string, saleId: string, clientCommandId: string) {
    const receipt = await this.get(userId, saleId, clientCommandId);
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
        await this.authorization.requireInTransaction(tx, userId, workspaceId, [
          'adSales.sales.view',
        ]);
        await cancelPriceBatchOperation(tx, {
          id: receipt.id,
          workspaceId,
          actorUserId: userId,
          saleId,
        });
      });
    } catch (error) {
      if (isAdSalePlacementWriteConflict(error)) throw stale();
      throw error;
    }
    return this.get(userId, saleId, clientCommandId);
  }
}
