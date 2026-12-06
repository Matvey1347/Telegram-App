import { Injectable } from '@nestjs/common';
import { TelegramPostBatchDeliveryStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramPostBatchLifecycleLane } from './telegram-post-batch-lifecycle.utils';
import { terminalPostBatchRepairWhere } from './telegram-post-batch-status.service';

@Injectable()
export class TelegramPostBatchDueReadService {
  constructor(private readonly prisma: PrismaService) {}

  async nextDueAt(lane?: TelegramPostBatchLifecycleLane) {
    const publication =
      lane === 'maintenance'
        ? []
        : [
            this.earliest('nextAttemptAt', {
              status: TelegramPostBatchDeliveryStatus.SCHEDULED,
              nextAttemptAt: { not: null },
            }),
            this.earliest('nextAttemptAt', {
              status: TelegramPostBatchDeliveryStatus.FAILED,
              nextAttemptAt: { not: null },
            }),
            this.earliest('claimExpiresAt', {
              status: TelegramPostBatchDeliveryStatus.PUBLISHING,
              claimExpiresAt: { not: null },
            }),
          ];
    const maintenance =
      lane === 'publication'
        ? []
        : [
            this.earliest('deleteAt', {
              status: TelegramPostBatchDeliveryStatus.PUBLISHED,
              deleteAt: { not: null },
            }),
            this.earliest('nextAttemptAt', {
              status: TelegramPostBatchDeliveryStatus.DELETE_FAILED,
              nextAttemptAt: { not: null },
            }),
            this.earliest('claimExpiresAt', {
              status: TelegramPostBatchDeliveryStatus.DELETING,
              claimExpiresAt: { not: null },
            }),
          ];
    const [publicationRows, maintenanceRows, terminalBatch] = await Promise.all(
      [
        Promise.all(publication),
        Promise.all(maintenance),
        lane === 'publication'
          ? null
          : this.prisma.telegramPostBatch.findFirst({
              where: terminalPostBatchRepairWhere(),
              orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
              select: { updatedAt: true },
            }),
      ],
    );
    const [scheduled, failed, publishing] = publicationRows;
    const [published, deleteFailed, deleting] = maintenanceRows;
    const dates = [
      scheduled?.nextAttemptAt,
      failed?.nextAttemptAt,
      publishing?.claimExpiresAt,
      published?.deleteAt,
      deleteFailed?.nextAttemptAt,
      deleting?.claimExpiresAt,
      terminalBatch?.updatedAt,
    ].filter((value): value is Date => Boolean(value));
    return dates.length
      ? new Date(Math.min(...dates.map((date) => date.getTime())))
      : null;
  }

  private earliest(
    field: 'nextAttemptAt' | 'claimExpiresAt' | 'deleteAt',
    where: Record<string, unknown>,
  ) {
    return this.prisma.telegramPostBatchDelivery.findFirst({
      where: { ...where, batch: { status: 'ACTIVE' } },
      orderBy: [{ [field]: 'asc' }, { id: 'asc' }],
      select: {
        nextAttemptAt: true,
        claimExpiresAt: true,
        deleteAt: true,
      },
    });
  }
}
