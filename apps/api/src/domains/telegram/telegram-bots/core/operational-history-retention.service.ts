import { Injectable } from '@nestjs/common';
import {
  ScheduledTaskRunStatus,
  TelegramBotDeliveryStatus,
  TelegramBotUpdateStatus,
} from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { OPERATIONAL_HISTORY_RETENTION_CONFIG } from './operational-history-retention.config';

const DAY_MS = 24 * 60 * 60_000;
const BATCH_SIZE = 500;

@Injectable()
export class OperationalHistoryRetentionService {
  constructor(private readonly prisma: PrismaService) {}

  async cleanup(now = new Date()) {
    const botCutoff = this.cutoff(
      now,
      OPERATIONAL_HISTORY_RETENTION_CONFIG.telegramBotDays,
    );
    const taskCutoff = this.cutoff(
      now,
      OPERATIONAL_HISTORY_RETENTION_CONFIG.scheduledTaskRunDays,
    );
    const [updates, deliveries, taskRuns, systemBotUpdates] = await Promise.all(
      [
        this.prisma.telegramBotUpdateLog.findMany({
          where: {
            createdAt: { lt: botCutoff },
            status: {
              in: [
                TelegramBotUpdateStatus.PROCESSED,
                TelegramBotUpdateStatus.SKIPPED,
                TelegramBotUpdateStatus.FAILED,
                TelegramBotUpdateStatus.DUPLICATE,
              ],
            },
          },
          select: { id: true },
          take: BATCH_SIZE,
        }),
        this.prisma.telegramBotDelivery.findMany({
          where: {
            createdAt: { lt: botCutoff },
            status: {
              in: [
                TelegramBotDeliveryStatus.SENT,
                TelegramBotDeliveryStatus.FAILED,
                TelegramBotDeliveryStatus.CANCELLED,
              ],
            },
          },
          select: { id: true },
          take: BATCH_SIZE,
        }),
        this.prisma.scheduledTaskRun.findMany({
          where: {
            finishedAt: { lt: taskCutoff },
            status: {
              in: [
                ScheduledTaskRunStatus.SUCCESS,
                ScheduledTaskRunStatus.FAILED,
                ScheduledTaskRunStatus.SKIPPED,
              ],
            },
          },
          select: { id: true },
          take: BATCH_SIZE,
        }),
        this.prisma.telegramSystemBotUpdateLog.findMany({
          where: {
            createdAt: { lt: botCutoff },
            status: { in: ['PROCESSED', 'FAILED'] },
          },
          select: { id: true },
          take: BATCH_SIZE,
        }),
      ],
    );
    const [deletedUpdates, deletedDeliveries, deletedTasks, deletedSystem] =
      await Promise.all([
        updates.length
          ? this.prisma.telegramBotUpdateLog.deleteMany({
              where: {
                id: { in: updates.map(({ id }) => id) },
                createdAt: { lt: botCutoff },
                status: {
                  in: [
                    TelegramBotUpdateStatus.PROCESSED,
                    TelegramBotUpdateStatus.SKIPPED,
                    TelegramBotUpdateStatus.FAILED,
                    TelegramBotUpdateStatus.DUPLICATE,
                  ],
                },
              },
            })
          : { count: 0 },
        deliveries.length
          ? this.prisma.telegramBotDelivery.deleteMany({
              where: {
                id: { in: deliveries.map(({ id }) => id) },
                createdAt: { lt: botCutoff },
                status: {
                  in: [
                    TelegramBotDeliveryStatus.SENT,
                    TelegramBotDeliveryStatus.FAILED,
                    TelegramBotDeliveryStatus.CANCELLED,
                  ],
                },
              },
            })
          : { count: 0 },
        taskRuns.length
          ? this.prisma.scheduledTaskRun.deleteMany({
              where: {
                id: { in: taskRuns.map(({ id }) => id) },
                finishedAt: { lt: taskCutoff },
                status: {
                  in: [
                    ScheduledTaskRunStatus.SUCCESS,
                    ScheduledTaskRunStatus.FAILED,
                    ScheduledTaskRunStatus.SKIPPED,
                  ],
                },
              },
            })
          : { count: 0 },
        systemBotUpdates.length
          ? this.prisma.telegramSystemBotUpdateLog.deleteMany({
              where: {
                id: { in: systemBotUpdates.map(({ id }) => id) },
                createdAt: { lt: botCutoff },
                status: { in: ['PROCESSED', 'FAILED'] },
              },
            })
          : { count: 0 },
      ]);
    const linkTokens = await this.deleteExpiredLinkTokens(now);
    await this.deleteExpiredBotInviteEvents(now);
    return {
      updateLogs: deletedUpdates.count,
      deliveries: deletedDeliveries.count,
      scheduledTaskRuns: deletedTasks.count,
      systemBotUpdateLogs: deletedSystem.count,
      systemBotLinkTokens: linkTokens,
    };
  }

  private async deleteExpiredBotInviteEvents(now: Date) {
    const cutoff = new Date(now.getTime() - 7 * DAY_MS);
    for (;;) {
      const rows = await this.prisma.telegramBotInviteEvent.findMany({
        where: { occurredAt: { lt: cutoff } }, orderBy: { occurredAt: 'asc' }, select: { id: true }, take: 1000,
      });
      if (!rows.length) break;
      await this.prisma.telegramBotInviteEvent.deleteMany({ where: { id: { in: rows.map(({ id }) => id) }, occurredAt: { lt: cutoff } } });
      if (rows.length < 1000) break;
    }
  }

  /** Deletes one bounded batch per run via the expiresAt index; active/unexpired links are never matched. */
  private async deleteExpiredLinkTokens(now: Date) {
    const cutoff = new Date(
      now.getTime() -
        OPERATIONAL_HISTORY_RETENTION_CONFIG.systemBotLinkTokenGraceHours *
          60 *
          60_000,
    );
    const rows = await this.prisma.systemBotLinkToken.findMany({
      where: { expiresAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { expiresAt: 'asc' },
      take: OPERATIONAL_HISTORY_RETENTION_CONFIG.systemBotLinkTokenBatch,
    });
    if (!rows.length) return 0;
    const result = await this.prisma.systemBotLinkToken.deleteMany({
      where: {
        id: { in: rows.map((row) => row.id) },
        expiresAt: { lt: cutoff },
      },
    });
    return result.count;
  }

  private cutoff(now: Date, days: number) {
    return new Date(now.getTime() - days * DAY_MS);
  }
}
