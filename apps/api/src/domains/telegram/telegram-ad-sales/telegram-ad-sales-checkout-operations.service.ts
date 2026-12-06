import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { TelegramAdSaleCheckoutOperation } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  recoverAcceptedAdPlacementSchedule,
  recoverVerifiedCheckoutPublication,
} from './telegram-ad-single-placement-publication';

const HISTORY_LIMIT = 20;

const operationSelect = {
  id: true,
  telegramAdSaleId: true,
  financeSkipped: true,
  createdAt: true,
  stages: {
    orderBy: { ordinal: 'asc' },
    select: {
      telegramAdSalePlacementId: true,
      telegramChannelId: true,
      bookedAt: true,
      phase: true,
      attempts: true,
      managedPostId: true,
      errorCode: true,
    },
  },
} as const satisfies Prisma.TelegramAdSaleCheckoutOperationSelect;

type Operation = Prisma.TelegramAdSaleCheckoutOperationGetPayload<{
  select: typeof operationSelect;
}>;
type StageStatus = TelegramAdSaleCheckoutOperation['stages'][number]['status'];

const stageStatus: Record<Operation['stages'][number]['phase'], StageStatus> = {
  DRAFT: 'PENDING_DRAFT',
  SCHEDULE: 'PENDING_SCHEDULE',
  SCHEDULED: 'SCHEDULED',
  VERIFY: 'CHECK_REQUIRED',
  FAILED: 'FAILED',
};

function operationStatus(
  stages: Operation['stages'],
): TelegramAdSaleCheckoutOperation['status'] {
  const active = stages.some(
    ({ phase }) => phase === 'DRAFT' || phase === 'SCHEDULE',
  );
  if (active)
    return stages.some(
      ({ attempts, phase }) => attempts > 0 || phase !== 'DRAFT',
    )
      ? 'RUNNING'
      : 'PENDING';
  if (stages.some(({ phase }) => phase === 'VERIFY')) return 'CHECK_REQUIRED';
  if (stages.every(({ phase }) => phase === 'SCHEDULED')) return 'SCHEDULED';
  if (stages.some(({ phase }) => phase === 'SCHEDULED')) return 'PARTIAL';
  return 'FAILED';
}

@Injectable()
export class TelegramAdSalesCheckoutOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
  ) {}

  async detailForActor(actorUserId: string, id: string) {
    return this.detail(
      actorUserId,
      await this.workspace.resolveWorkspaceIdForUser(actorUserId),
      id,
    );
  }

  async detail(actorUserId: string, workspaceId: string, id: string) {
    const operation =
      await this.prisma.telegramAdSaleCheckoutOperation.findUnique({
        where: { id, actorUserId, workspaceId },
        select: operationSelect,
      });
    if (!operation) throw new NotFoundException('Checkout operation not found');
    return (await this.present(workspaceId, [operation]))[0];
  }

  async history(actorUserId: string, workspaceId: string) {
    const operations =
      await this.prisma.telegramAdSaleCheckoutOperation.findMany({
        where: { actorUserId, workspaceId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: HISTORY_LIMIT,
        select: operationSelect,
      });
    return this.present(workspaceId, operations);
  }

  async check(
    actorUserId: string,
    workspaceId: string,
    id: string,
    saleId: string,
  ) {
    const operation =
      await this.prisma.telegramAdSaleCheckoutOperation.findUnique({
        where: { id, actorUserId, workspaceId, telegramAdSaleId: saleId },
        select: {
          stages: {
            where: { phase: 'VERIFY', managedPostId: { not: null } },
            select: {
              id: true,
              telegramAdSalePlacementId: true,
              telegramChannelId: true,
              managedPostId: true,
              bookedAt: true,
            },
          },
        },
      });
    if (!operation) throw new NotFoundException('Checkout operation not found');
    const placements = operation.stages.length
      ? await this.prisma.telegramAdSalePlacement.findMany({
          where: {
            workspaceId,
            telegramAdSaleId: saleId,
            id: {
              in: operation.stages.map(
                (stage) => stage.telegramAdSalePlacementId,
              ),
            },
          },
          select: {
            id: true,
            workspaceId: true,
            telegramAdSaleId: true,
            telegramChannelId: true,
            managedPostId: true,
            scheduledAt: true,
            updatedAt: true,
          },
        })
      : [];
    const byId = new Map(
      placements.map((placement) => [placement.id, placement]),
    );
    for (const stage of operation.stages) {
      const placement = byId.get(stage.telegramAdSalePlacementId);
      if (
        !placement ||
        placement.managedPostId !== stage.managedPostId ||
        placement.telegramChannelId !== stage.telegramChannelId ||
        placement.scheduledAt.getTime() !== stage.bookedAt.getTime()
      )
        continue;
      try {
        const settle = async (tx: Prisma.TransactionClient) => {
          const settled = await tx.telegramAdSaleCheckoutStage.updateMany({
            where: {
              id: stage.id,
              operationId: id,
              phase: 'VERIFY',
              managedPostId: stage.managedPostId,
            },
            data: { phase: 'SCHEDULED', errorCode: null },
          });
          if (!settled.count)
            throw new ConflictException(
              'Checkout stage changed during verification',
            );
        };
        if (
          await recoverVerifiedCheckoutPublication(
            this.prisma,
            placement,
            settle,
          )
        )
          continue;
        await recoverAcceptedAdPlacementSchedule(
          this.prisma,
          placement,
          settle,
        );
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
      }
    }
    return this.detail(actorUserId, workspaceId, id);
  }

  private async present(
    workspaceId: string,
    operations: Operation[],
  ): Promise<TelegramAdSaleCheckoutOperation[]> {
    const ids = operations.flatMap((operation) =>
      operation.stages.flatMap((stage) =>
        stage.managedPostId ? [stage.telegramAdSalePlacementId] : [],
      ),
    );
    const publications = ids.length
      ? await this.prisma.telegramAdSalePlacement.findMany({
          where: {
            workspaceId,
            id: { in: ids },
            managedPost: {
              is: {
                workspaceId,
                status: 'PUBLISHED',
                telegramIdVerificationStatus: 'VERIFIED',
                telegramMessageIds: { isEmpty: false },
                publishedAt: { not: null },
              },
            },
          },
          select: {
            id: true,
            telegramAdSaleId: true,
            telegramChannelId: true,
            managedPostId: true,
            scheduledAt: true,
            managedPost: { select: { publishedAt: true } },
          },
        })
      : [];
    const publicationsById = new Map(
      publications.map((item) => [item.id, item]),
    );
    return operations.map((operation) => ({
      id: operation.id,
      saleId: operation.telegramAdSaleId,
      financeSkipped: operation.financeSkipped,
      createdAt: operation.createdAt.toISOString(),
      status: operationStatus(operation.stages),
      total: operation.stages.length,
      completed: operation.stages.filter(
        ({ phase }) => phase !== 'DRAFT' && phase !== 'SCHEDULE',
      ).length,
      stages: operation.stages.map((stage) => {
        const published = publicationsById.get(stage.telegramAdSalePlacementId);
        const publishedAt =
          published?.managedPostId === stage.managedPostId &&
          published?.telegramAdSaleId === operation.telegramAdSaleId &&
          published.telegramChannelId === stage.telegramChannelId &&
          published.scheduledAt.getTime() === stage.bookedAt.getTime()
            ? published.managedPost?.publishedAt?.toISOString()
            : undefined;
        return {
          placementId: stage.telegramAdSalePlacementId,
          channelId: stage.telegramChannelId,
          scheduledAt: stage.bookedAt.toISOString(),
          status: stageStatus[stage.phase],
          ...(stage.managedPostId && { managedPostId: stage.managedPostId }),
          ...(stage.errorCode && { errorCode: stage.errorCode }),
          ...(publishedAt && { publishedAt }),
        };
      }),
    }));
  }
}
