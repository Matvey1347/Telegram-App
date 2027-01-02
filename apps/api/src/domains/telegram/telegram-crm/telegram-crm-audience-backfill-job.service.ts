import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmAudienceBackfillService } from './telegram-crm-audience-backfill.service';
import { onAudienceBackfillWake } from './telegram-crm-audience-backfill-wake';

const LEASE_MS = 300_000;
class BackfillDeferred extends Error {}

@Injectable()
export class TelegramCrmAudienceBackfillJob
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(TelegramCrmAudienceBackfillJob.name);
  private timer?: NodeJS.Timeout;
  private timerDueAt?: number;
  private unsubscribe?: () => void;
  private stopped = false;
  private running = false;
  private wakePending = false;
  private activated = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly backfill: TelegramCrmAudienceBackfillService,
  ) {}

  onApplicationBootstrap() {
    this.unsubscribe = onAudienceBackfillWake(() => void this.drain());
    void this.drain();
  }
  onModuleDestroy() {
    this.stopped = true;
    this.unsubscribe?.();
    if (this.timer) clearTimeout(this.timer);
  }

  async ensure(workspaceId: string) {
    await this.prisma.telegramCrmAudienceBackfillJob.upsert({
      where: { workspaceId },
      create: { workspaceId, startedAt: new Date() },
      update: {},
    });
  }

  async activate() {
    const starts = new Date(Date.now() + 15 * 60_000);
    await this.prisma.$executeRaw`
      INSERT INTO "TelegramCrmAudienceBackfillJob" ("workspaceId")
      SELECT t."workspaceId" FROM "TelegramAdvertiserTag" t
      WHERE t."systemKey" IS NULL AND (t."audienceKey" IN ('внут', 'внеш') OR (t."audienceKey" IS NULL AND lower(t.name) IN ('внут', 'внеш')))
      GROUP BY t."workspaceId" HAVING count(DISTINCT COALESCE(t."audienceKey", lower(t.name))) = 2
      ON CONFLICT ("workspaceId") DO NOTHING
    `;
    await this.prisma.telegramCrmAudienceBackfillJob.updateMany({
      where: { startedAt: null, finishedAt: null },
      data: { startedAt: starts, leaseUntil: starts },
    });
    this.activated = true;
  }

  async status(workspaceId: string) {
    const job = await this.prisma.telegramCrmAudienceBackfillJob.findUnique({
      where: { workspaceId },
    });
    return (
      job && {
        scanned: job.scanned,
        currentCpm: job.currentCpm,
        approximateViews: job.approximateViews,
        deferred: job.deferred,
        reconciled: job.reconciled,
        finished: !!job.finishedAt,
      }
    );
  }

  private schedule(delay: number) {
    if (this.stopped) return;
    const dueAt = Date.now() + Math.max(250, delay);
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
      Math.max(250, dueAt - Date.now()),
    );
    this.timer.unref();
  }

  async runOne(workspaceId?: string): Promise<boolean> {
    const now = new Date();
    const job = await this.prisma.telegramCrmAudienceBackfillJob.findFirst({
      where: {
        ...(workspaceId ? { workspaceId } : {}),
        finishedAt: null,
        startedAt: { not: null },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
      },
      orderBy: { workspaceId: 'asc' },
    });
    if (!job) return false;
    const token = randomUUID();
    const claimed = await this.prisma.telegramCrmAudienceBackfillJob.updateMany(
      {
        where: {
          workspaceId: job.workspaceId,
          finishedAt: null,
          OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
        },
        data: {
          claimToken: token,
          leaseUntil: new Date(Date.now() + LEASE_MS),
        },
      },
    );
    if (!claimed.count) return true;
    try {
      let renewedAt = Date.now();
      const renew = async () => {
        if (Date.now() - renewedAt < 60_000) return;
        const renewed =
          await this.prisma.telegramCrmAudienceBackfillJob.updateMany({
            where: { workspaceId: job.workspaceId, claimToken: token },
            data: { leaseUntil: new Date(Date.now() + LEASE_MS) },
          });
        if (!renewed.count) throw new Error('Audience backfill lease lost');
        renewedAt = Date.now();
      };
      if (!job.reconcileDone) {
        const reconciliation = await this.backfill.reconcilePage(
          job.workspaceId,
          job.reconcileCursor ?? '',
          renew,
        );
        const saved =
          await this.prisma.telegramCrmAudienceBackfillJob.updateMany({
            where: { workspaceId: job.workspaceId, claimToken: token },
            data: {
              reconcileCursor: reconciliation.next,
              reconcileDone: !reconciliation.next,
              reconciled: { increment: reconciliation.scanned },
              ...(reconciliation.next
                ? { claimToken: null, leaseUntil: null }
                : {}),
            },
          });
        if (!saved.count) throw new Error('Audience backfill lease lost');
        if (reconciliation.next) return true;
      }
      const before =
        job.cursorSentAt && job.cursorId
          ? { sentAt: job.cursorSentAt, id: job.cursorId }
          : undefined;
      const page = await this.backfill.page(
        job.workspaceId,
        before,
        job.startedAt!,
        renew,
      );
      const saved = await this.prisma.telegramCrmAudienceBackfillJob.updateMany(
        {
          where: { workspaceId: job.workspaceId, claimToken: token },
          data: {
            scanned: { increment: page.scanned },
            currentCpm: { increment: page.currentCpm },
            approximateViews: { increment: page.approximateViews },
            deferred: { increment: page.deferred },
            cursorSentAt: page.next?.sentAt ?? null,
            cursorId: page.next?.id ?? null,
            finishedAt: page.next ? null : new Date(),
            claimToken: null,
            leaseUntil: null,
          },
        },
      );
      if (saved.count && !page.next) {
        this.logger.log(
          `CRM audience history completed for workspace ${job.workspaceId}: scanned=${job.scanned + page.scanned}, classifiedWithCurrentCpm=${job.currentCpm + page.currentCpm}, classifiedWithApproximateViews=${job.approximateViews + page.approximateViews}`,
        );
      }
      return true;
    } catch (error) {
      await this.prisma.telegramCrmAudienceBackfillJob.updateMany({
        where: { workspaceId: job.workspaceId, claimToken: token },
        data: { claimToken: null, leaseUntil: new Date(Date.now() + 30_000) },
      });
      throw new BackfillDeferred('Audience backfill deferred', {
        cause: error,
      });
    }
  }

  async drain() {
    if (this.stopped) return;
    if (this.running) {
      this.wakePending = true;
      return;
    }
    this.running = true;
    try {
      if (!this.activated) await this.activate();
      if (await this.runOne()) this.schedule(5_000);
      else {
        const next = await this.prisma.telegramCrmAudienceBackfillJob.findFirst(
          {
            where: { finishedAt: null, leaseUntil: { not: null } },
            orderBy: { leaseUntil: 'asc' },
            select: { leaseUntil: true },
          },
        );
        if (next?.leaseUntil)
          this.schedule(next.leaseUntil.getTime() - Date.now());
      }
    } catch (error) {
      this.logger.warn(
        'CRM audience history backfill failed; it will be retried',
      );
      this.schedule(error instanceof BackfillDeferred ? 250 : 30_000);
    } finally {
      this.running = false;
      if (this.wakePending && !this.stopped) {
        this.wakePending = false;
        this.schedule(250);
      }
    }
  }
}
