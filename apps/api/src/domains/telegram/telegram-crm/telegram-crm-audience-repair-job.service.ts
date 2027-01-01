import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmAudienceRepairService } from './telegram-crm-audience-repair.service';

const LEASE_MS = 5 * 60_000;
const RETRY_MS = 30_000;

/** Processes only repair jobs seeded by the migration; no work or polling once empty. */
@Injectable()
export class TelegramCrmAudienceRepairJobService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TelegramCrmAudienceRepairJobService.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private running = false;

  constructor(private readonly prisma: PrismaService, private readonly repair: TelegramCrmAudienceRepairService) {}

  onApplicationBootstrap() { void this.drain(); }
  onModuleDestroy() { this.stopped = true; if (this.timer) clearTimeout(this.timer); }

  private schedule(delay: number) {
    if (this.stopped || this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.drain(); }, Math.max(100, delay));
    this.timer.unref();
  }

  async drain() {
    if (this.stopped || this.running) return;
    this.running = true;
    try {
      while (!this.stopped) {
        const now = new Date();
        const job = await this.prisma.telegramCrmAudienceRepairJob.findFirst({
          where: { OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] }, orderBy: { workspaceId: 'asc' },
        });
        if (!job) {
          const next = await this.prisma.telegramCrmAudienceRepairJob.findFirst({ where: { leaseUntil: { not: null } }, orderBy: { leaseUntil: 'asc' }, select: { leaseUntil: true } });
          if (next?.leaseUntil) this.schedule(next.leaseUntil.getTime() - Date.now());
          return;
        }
        const token = randomUUID();
        const claimed = await this.prisma.telegramCrmAudienceRepairJob.updateMany({
          where: { workspaceId: job.workspaceId, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
          data: { claimToken: token, leaseUntil: new Date(now.getTime() + LEASE_MS) },
        });
        if (!claimed.count) continue;
        try {
          await this.runWorkspace(job.workspaceId);
          await this.prisma.telegramCrmAudienceRepairJob.deleteMany({ where: { workspaceId: job.workspaceId, claimToken: token } });
        } catch {
          this.logger.warn('CRM audience repair failed; it will be retried');
          await this.prisma.telegramCrmAudienceRepairJob.updateMany({ where: { workspaceId: job.workspaceId, claimToken: token }, data: { claimToken: null, leaseUntil: new Date(Date.now() + RETRY_MS) } });
        }
      }
    } catch {
      this.logger.warn('CRM audience repair queue unavailable; it will be retried');
      this.schedule(RETRY_MS);
    } finally { this.running = false; }
  }

  async runWorkspace(workspaceId: string) {
    for (const kind of ['contact', 'dialog'] as const) {
      for (let batchNumber = 0; batchNumber < 1000; batchNumber++) {
        const table = Prisma.raw(kind === 'contact' ? '"TelegramAdvertiserTagAssignment"' : '"TelegramCrmConversationTagAssignment"');
        const key = Prisma.raw(kind === 'contact' ? '"advertiserId"' : '"conversationId"');
        const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT a.${key} AS id FROM ${table} a
          JOIN "TelegramAdvertiserTag" t ON t.id = a."tagId" AND t."workspaceId" = a."workspaceId"
          WHERE a."workspaceId" = ${workspaceId} AND (t."audienceKey" IN ('внут', 'внеш') OR (t."audienceKey" IS NULL AND t."systemKey" IS NULL AND lower(t.name) IN ('внут', 'внеш')))
          GROUP BY a.${key}
          HAVING bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внут') AND bool_or(COALESCE(t."audienceKey", lower(t.name)) = 'внеш')
          ORDER BY a.${key} LIMIT 50
        `);
        if (!rows.length) break;
        for (const row of rows) {
          if (this.stopped) throw new Error('CRM audience repair stopped');
          const changed = await this.repair.repair(workspaceId, kind === 'contact' ? { contactId: row.id } : { conversationId: row.id });
          if (!changed) throw new Error('CRM audience repair changed concurrently');
        }
        if (batchNumber === 999) throw new Error('CRM audience repair batch limit reached');
      }
    }
  }
}
