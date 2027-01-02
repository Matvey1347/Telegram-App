import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmAudienceAssignmentService } from './telegram-crm-audience-assignment.service';
import { onAudienceMessageWake } from './telegram-crm-audience-message-wake';
import { onAudienceRepairWake } from './telegram-crm-audience-repair-wake';
import { TelegramCrmAudienceReconcileService } from './telegram-crm-audience-reconcile.service';

@Injectable()
export class TelegramCrmAudienceMessageWorker
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(TelegramCrmAudienceMessageWorker.name);
  private running = false;
  private wakePending = false;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private timerDueAt?: number;
  private unsubscribe?: () => void;
  private unsubscribeRepair?: () => void;
  constructor(
    private readonly prisma: PrismaService,
    private readonly assignment: TelegramCrmAudienceAssignmentService,
    @Optional()
    private readonly reconcile?: TelegramCrmAudienceReconcileService,
  ) {}

  onApplicationBootstrap() {
    this.unsubscribe = onAudienceMessageWake(() => void this.drain());
    this.unsubscribeRepair = onAudienceRepairWake(() => void this.drain());
    void this.drain();
  }

  onModuleDestroy() {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribeRepair?.();
    if (this.timer) clearTimeout(this.timer);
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

  async drain() {
    if (this.stopped) return;
    if (this.running) {
      this.wakePending = true;
      return;
    }
    this.running = true;
    let full = false;
    try {
      for (let count = 0; count < 50 && !this.stopped; count++) {
        const [link] = await this.prisma.$queryRaw<
          Array<{
            id: string;
            workspaceId: string;
            contactId: string | null;
            audienceReconcileRetryAt: Date | null;
          }>
        >`
        SELECT "id", "workspaceId", "contactId", "audienceReconcileRetryAt" FROM "TelegramCrmConversation"
        WHERE "audienceReconcilePending" AND ("audienceReconcileRetryAt" IS NULL OR "audienceReconcileRetryAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))
        ORDER BY "id" LIMIT 1
      `;
        if (link) {
          try {
            await (
              this.reconcile ??
              new TelegramCrmAudienceReconcileService(this.prisma)
            ).process(link.workspaceId, link.id);
          } catch {
            this.logger.warn(
              'CRM audience attachment reconciliation failed; it will be retried',
            );
            await this.prisma.telegramCrmConversation.updateMany({
              where: {
                id: link.id,
                workspaceId: link.workspaceId,
                contactId: link.contactId,
                audienceReconcilePending: true,
                audienceReconcileRetryAt: link.audienceReconcileRetryAt,
              },
              data: {
                audienceReconcileRetryAt: new Date(Date.now() + 300_000),
              },
            });
          }
          full = count === 49;
          continue;
        }
        const [message] = await this.prisma.$queryRaw<
          Array<{
            id: string;
            workspaceId: string;
            text: string | null;
            sentAt: Date;
            editedAt: Date | null;
            audienceRetryAt: Date | null;
          }>
        >`
        SELECT "id", "workspaceId", "text", "sentAt", "editedAt", "audienceRetryAt"
        FROM "TelegramCrmMessage" WHERE "audiencePending" AND ("audienceRetryAt" IS NULL OR "audienceRetryAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))
        ORDER BY "createdAt", "id" LIMIT 1
      `;
        if (!message) {
          const [next] = await this.prisma.$queryRaw<
            Array<{ due: Date | null }>
          >`
          SELECT min(due) AS due FROM (
            SELECT "audienceRetryAt" AS due FROM "TelegramCrmMessage" WHERE "audiencePending" AND "audienceRetryAt" IS NOT NULL
            UNION ALL
            SELECT "audienceReconcileRetryAt" AS due FROM "TelegramCrmConversation" WHERE "audienceReconcilePending" AND "audienceReconcileRetryAt" IS NOT NULL
          ) retries
        `;
          if (next?.due) this.schedule(next.due.getTime() - Date.now());
          return;
        }
        const where = {
          id: message.id,
          workspaceId: message.workspaceId,
          audiencePending: true,
          text: message.text,
          sentAt: message.sentAt,
          editedAt: message.editedAt,
          audienceRetryAt: message.audienceRetryAt,
        };
        try {
          await this.assignment.process(message.workspaceId, message.id);
          await this.prisma.telegramCrmMessage.updateMany({
            where,
            data: { audiencePending: false, audienceRetryAt: null },
          });
        } catch {
          this.logger.warn(
            'CRM audience message processing failed; it will be retried',
          );
          await this.prisma.telegramCrmMessage.updateMany({
            where,
            data: { audienceRetryAt: new Date(Date.now() + 300_000) },
          });
        }
        full = count === 49;
      }
    } catch {
      this.logger.warn(
        'CRM audience message processing failed; it will be retried',
      );
      this.schedule(300_000);
    } finally {
      this.running = false;
      if (this.wakePending && !this.stopped) {
        this.wakePending = false;
        void this.drain();
      } else if (full) this.schedule(250);
    }
  }
}
