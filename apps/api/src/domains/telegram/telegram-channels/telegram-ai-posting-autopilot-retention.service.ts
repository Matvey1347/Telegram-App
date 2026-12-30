import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { REPORT_STAGE } from './telegram-ai-posting-autopilot-report-outbox';
import { SHARED_BATCH_STAGE } from './telegram-ai-posting-autopilot-shared-batch';

const RETENTION_MS = 90 * 24 * 60 * 60_000;
const BATCH = 500;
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
    const expired: Prisma.TelegramAiPostingAutopilotRunWhereInput = {
      status: { in: FINISHED },
      createdAt: { lt: new Date(now.getTime() - RETENTION_MS) },
      // A report not sent yet: held for a later run, being sent or resent.
      stages: {
        none: {
          stage: { in: [REPORT_STAGE, SHARED_BATCH_STAGE] },
          status: { in: ['PENDING', 'ATTACHED', 'DEFERRED'] },
        },
      },
      // A delivery being sent right now, or with a retry left.
      notificationDeliveries: {
        none: {
          OR: [
            // Its claim expiring does not prove the send has ended.
            { status: 'SENDING' },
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
