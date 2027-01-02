import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmAudienceRepairService } from './telegram-crm-audience-repair.service';
import { TelegramCrmSystemTagsService } from './telegram-crm-system-tags.service';
import { onAudienceRepairWake } from './telegram-crm-audience-repair-wake';

const LEASE_MS = 5 * 60_000;
const RETRY_MS = 30_000;
const ROLLOUT_RECHECK_MS = 15 * 60_000;
class AudienceRepairLeaseLost extends Error {}

/** Processes only repair jobs seeded by the migration; no work or polling once empty. */
@Injectable()
export class TelegramCrmAudienceRepairJobService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(
    TelegramCrmAudienceRepairJobService.name,
  );
  private timer?: NodeJS.Timeout;
  private timerDueAt?: number;
  private stopped = false;
  private running = false;
  private unsubscribe?: () => void;

  constructor(
    private readonly prisma: PrismaService,
    private readonly repair: TelegramCrmAudienceRepairService,
    @Optional() private readonly purchases?: TelegramCrmSystemTagsService,
  ) {}

  onApplicationBootstrap() {
    this.unsubscribe = onAudienceRepairWake(() => {
      void this.drain();
    });
    void this.drain();
  }
  onModuleDestroy() {
    this.stopped = true;
    this.unsubscribe?.();
    if (this.timer) clearTimeout(this.timer);
  }

  private schedule(delay: number) {
    if (this.stopped) return;
    const dueAt = Date.now() + Math.max(100, delay);
    if (this.timer && this.timerDueAt != null && this.timerDueAt <= dueAt)
      return;
    if (this.timer) clearTimeout(this.timer);
    this.timerDueAt = dueAt;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        this.timerDueAt = undefined;
        void this.drain();
      },
      Math.max(100, dueAt - Date.now()),
    );
    this.timer.unref();
  }

  async drain(workspaceId?: string) {
    if (this.stopped || this.running) return;
    this.running = true;
    try {
      while (!this.stopped) {
        const now = new Date();
        const job = await this.prisma.telegramCrmAudienceRepairJob.findFirst({
          where: {
            ...(workspaceId ? { workspaceId } : {}),
            OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
          },
          orderBy: { workspaceId: 'asc' },
        });
        if (!job) {
          const next = await this.prisma.telegramCrmAudienceRepairJob.findFirst(
            {
              where: {
                ...(workspaceId ? { workspaceId } : {}),
                leaseUntil: { not: null },
              },
              orderBy: { leaseUntil: 'asc' },
              select: { leaseUntil: true },
            },
          );
          if (next?.leaseUntil)
            this.schedule(next.leaseUntil.getTime() - Date.now());
          return;
        }
        const token = randomUUID();
        const claimed =
          await this.prisma.telegramCrmAudienceRepairJob.updateMany({
            where: {
              workspaceId: job.workspaceId,
              OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
            },
            data: {
              claimToken: token,
              leaseUntil: new Date(now.getTime() + LEASE_MS),
            },
          });
        if (!claimed.count) continue;
        try {
          let lastRenewed = Date.now();
          const renew = async () => {
            if (Date.now() - lastRenewed < 60_000) return;
            const result =
              await this.prisma.telegramCrmAudienceRepairJob.updateMany({
                where: { workspaceId: job.workspaceId, claimToken: token },
                data: { leaseUntil: new Date(Date.now() + LEASE_MS) },
              });
            if (!result.count) throw new AudienceRepairLeaseLost();
            lastRenewed = Date.now();
          };
          await this.runWorkspace(job.workspaceId, renew);
          await this.retryPurchases(job.workspaceId, renew);
          const recheckAfter =
            (job.passesRemaining ?? 0) > 1
              ? new Date(Date.now() + ROLLOUT_RECHECK_MS)
              : job.passesRemaining === 1 &&
                  job.recheckAfter &&
                  job.recheckAfter.getTime() > Date.now()
                ? job.recheckAfter
                : null;
          const completed = recheckAfter
            ? await this.prisma.telegramCrmAudienceRepairJob.updateMany({
                where: {
                  workspaceId: job.workspaceId,
                  claimToken: token,
                  revision: job.revision,
                },
                data: {
                  passesRemaining: 1,
                  recheckAfter,
                  claimToken: null,
                  leaseUntil: recheckAfter,
                  attempts: 0,
                },
              })
            : await this.prisma.telegramCrmAudienceRepairJob.deleteMany({
                where: {
                  workspaceId: job.workspaceId,
                  claimToken: token,
                  revision: job.revision,
                },
              });
          if (!completed.count)
            await this.prisma.telegramCrmAudienceRepairJob.updateMany({
              where: { workspaceId: job.workspaceId, claimToken: token },
              data: { claimToken: null, leaseUntil: null },
            });
        } catch {
          this.logger.warn('CRM audience repair failed; it will be retried');
          await this.prisma.telegramCrmAudienceRepairJob.updateMany({
            where: { workspaceId: job.workspaceId, claimToken: token },
            data: {
              claimToken: null,
              leaseUntil: new Date(
                Date.now() +
                  Math.min(
                    60 * 60_000,
                    RETRY_MS * 2 ** Math.min(job.attempts ?? 0, 7),
                  ),
              ),
              attempts: { increment: 1 },
            },
          });
        }
      }
    } catch {
      this.logger.warn(
        'CRM audience repair queue unavailable; it will be retried',
      );
      this.schedule(RETRY_MS);
    } finally {
      this.running = false;
    }
  }

  private async retryPurchases(
    workspaceId: string,
    renew: () => Promise<void>,
  ) {
    for (let batchNumber = 0; batchNumber < 1000; batchNumber++) {
      const rows = await this.prisma.telegramCrmAudiencePurchaseRetry.findMany({
        where: { workspaceId },
        orderBy: { advertiserId: 'asc' },
        take: 50,
      });
      if (!rows.length) return;
      if (!this.purchases)
        throw new Error('CRM purchase tag retry unavailable');
      for (const row of rows) {
        if (this.stopped) throw new Error('CRM purchase tag retry stopped');
        await renew();
        await this.purchases.syncPurchasedTags(workspaceId, row.advertiserId);
        const removed =
          await this.prisma.telegramCrmAudiencePurchaseRetry.deleteMany({
            where: {
              workspaceId,
              advertiserId: row.advertiserId,
              revision: row.revision,
            },
          });
        if (!removed.count)
          throw new Error('CRM purchase tag retry changed concurrently');
      }
    }
    throw new Error('CRM purchase tag retry batch limit reached');
  }

  async runWorkspace(workspaceId: string, renew?: () => Promise<void>) {
    let failed = false;
    for (const kind of ['contact', 'dialog'] as const) {
      let after = '';
      const table = Prisma.raw(
        kind === 'contact'
          ? '"TelegramAdvertiserTagAssignment"'
          : '"TelegramCrmConversationTagAssignment"',
      );
      const key = Prisma.raw(
        kind === 'contact' ? '"advertiserId"' : '"conversationId"',
      );
      const page = (cursor: string) =>
        this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT a.${key} AS id FROM ${table} a
        JOIN "TelegramAdvertiserTag" t ON t.id = a."tagId" AND t."workspaceId" = a."workspaceId"
        WHERE a."workspaceId" = ${workspaceId} AND a.${key} > ${cursor} AND (t."audienceKey" IN ('внут', 'внеш') OR (t."audienceKey" IS NULL AND t."systemKey" IS NULL AND lower(t.name) IN ('внут', 'внеш')))
        GROUP BY a.${key}
        HAVING bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внут') AND bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внеш')
        ORDER BY a.${key} LIMIT 50
      `);
      for (let batchNumber = 0; batchNumber < 1000; batchNumber++) {
        const rows = await page(after);
        if (!rows.length) break;
        for (const row of rows) {
          if (this.stopped) throw new Error('CRM audience repair stopped');
          try {
            await renew?.();
            const target =
              kind === 'contact'
                ? { contactId: row.id }
                : { conversationId: row.id };
            const changed = renew
              ? await this.repair.repair(workspaceId, target, renew)
              : await this.repair.repair(workspaceId, target);
            if (!changed) failed = true;
          } catch (error) {
            if (error instanceof AudienceRepairLeaseLost) throw error;
            failed = true;
          }
          after = row.id;
        }
        if (batchNumber === 999)
          throw new Error('CRM audience repair batch limit reached');
      }
      if ((await page('')).length) failed = true;
    }
    if (failed) throw new Error('Some CRM audience repairs need retry');
  }
}
