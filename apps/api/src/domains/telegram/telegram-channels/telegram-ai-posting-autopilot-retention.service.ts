import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { REPORT_STAGE } from './telegram-ai-posting-autopilot-report-outbox';

const RETENTION_MS = 90 * 24 * 60 * 60_000;
const BATCH = 500;
/** A send can outlive its claim lease, but not by a day. */
const SEND_GRACE_MS = 24 * 60 * 60_000;
const FINISHED = [
  'COMPLETED',
  'PARTIAL',
  'CRITICAL_COVERAGE',
  'FAILED',
  'STOPPED',
];

/**
 * Runs inside the daily `operational_history.cleanup` task, never on a
 * publication path and independently of whether any channel is due.
 */
@Injectable()
export class TelegramAiPostingAutopilotRetentionService {
  constructor(private readonly prisma: PrismaService) {}

  /** Stages and notification deliveries go with their run (cascade). */
  async cleanup(now = new Date()) {
    // A held report joins the next run of an enabled channel; without one it
    // is never sent and must not keep the history forever.
    const enabled = await this.prisma.telegramAiPostingSettings.findMany({
      where: { autopilotEnabled: true },
      select: { telegramChannelId: true },
    });
    const expired: Prisma.TelegramAiPostingAutopilotRunWhereInput = {
      status: { in: FINISHED },
      createdAt: { lt: new Date(now.getTime() - RETENTION_MS) },
      NOT: {
        telegramChannelId: {
          in: enabled.map((row) => row.telegramChannelId),
        },
        stages: { some: { stage: REPORT_STAGE, status: 'DEFERRED' } },
      },
      // A report still being sent, or waiting for a resend.
      stages: {
        none: { stage: REPORT_STAGE, status: { in: ['PENDING', 'ATTACHED'] } },
      },
      // A delivery being sent right now, or with a retry left.
      notificationDeliveries: {
        none: {
          OR: [
            {
              status: 'SENDING',
              claimExpiresAt: { gt: new Date(now.getTime() - SEND_GRACE_MS) },
            },
            {
              status: { in: ['PENDING', 'FAILED'] },
              attempts: { lt: 3 },
              nextAttemptAt: { not: null },
            },
          ],
        },
      },
    };
    let deleted = 0;
    for (;;) {
      const batch = await this.prisma.telegramAiPostingAutopilotRun.findMany({
        where: expired,
        select: { id: true },
        take: BATCH,
      });
      if (!batch.length) return deleted;
      const { count } =
        await this.prisma.telegramAiPostingAutopilotRun.deleteMany({
          where: { ...expired, id: { in: batch.map((run) => run.id) } },
        });
      deleted += count;
      if (batch.length < BATCH || !count) return deleted;
    }
  }
}
