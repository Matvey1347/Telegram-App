import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AUDIENCE_TAG_WHERE, audienceSide } from './telegram-crm-audience-tag';
import { onAudienceRepairWake } from './telegram-crm-audience-repair-wake';
import { lockCrmTagSettings } from './telegram-crm-system-tags.service';

const RECOVERY_MS = 5 * 60_000;
const BATCH_SIZE = 50;

/** Durable purchase events are processed independently of the payment transaction. */
@Injectable()
export class TelegramCrmAudiencePurchaseEventService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(
    TelegramCrmAudiencePurchaseEventService.name,
  );
  private timer?: NodeJS.Timeout;
  private timerDueAt?: number;
  private unsubscribe?: () => void;
  private running = false;
  private wakePending = false;
  private stopped = false;

  constructor(private readonly prisma: PrismaService) {}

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
    let activeEventId: string | undefined;
    let fullBatch = false;
    try {
      for (let i = 0; i < BATCH_SIZE && !this.stopped; i++) {
        activeEventId = undefined;
        const processed = await this.prisma.$transaction(async (tx) => {
          const [event] = await tx.$queryRaw<
            Array<{
              id: string;
              workspaceId: string;
              advertiserId: string;
              tagId: string;
            }>
          >`
            SELECT "id", "workspaceId", "advertiserId", "tagId"
            FROM "TelegramCrmAudiencePurchaseEvent"
            WHERE "availableAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
            ORDER BY "availableAt", "createdAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1
          `;
          if (!event) return false;
          activeEventId = event.id;
          await lockCrmTagSettings(tx, event.workspaceId);
          const contact = await tx.telegramAdvertiser.findFirst({
            where: { id: event.advertiserId, workspaceId: event.workspaceId },
            select: { id: true, audienceSuppressed: true },
          });
          const tag = await tx.telegramAdvertiserTag.findFirst({
            where: { id: event.tagId, workspaceId: event.workspaceId },
            select: {
              id: true,
              name: true,
              audienceKey: true,
              systemKey: true,
            },
          });
          const existing = await tx.telegramAdvertiserTagAssignment.findFirst({
            where: {
              workspaceId: event.workspaceId,
              advertiserId: event.advertiserId,
              tag: AUDIENCE_TAG_WHERE,
            },
            select: { tagId: true },
          });
          if (contact && !contact.audienceSuppressed && audienceSide(tag) && !existing) {
            await tx.telegramAdvertiserTagAssignment.createMany({
              data: [
                {
                  workspaceId: event.workspaceId,
                  advertiserId: event.advertiserId,
                  tagId: event.tagId,
                },
              ],
              skipDuplicates: true,
            });
          }
          await tx.telegramCrmAudiencePurchaseEvent.delete({
            where: { id: event.id },
          });
          return true;
        });
        if (!processed) {
          const next =
            await this.prisma.telegramCrmAudiencePurchaseEvent.findFirst({
              orderBy: { availableAt: 'asc' },
              select: { availableAt: true },
            });
          if (next)
            this.schedule(
              Math.max(5_000, next.availableAt.getTime() - Date.now()),
            );
          else if (this.timer) {
            clearTimeout(this.timer);
            this.timer = undefined;
            this.timerDueAt = undefined;
          }
          return;
        }
        fullBatch = i === BATCH_SIZE - 1;
      }
    } catch {
      this.logger.warn(
        'CRM purchase audience event failed; it will be retried',
      );
      if (activeEventId) {
        const deferred = await this.prisma.telegramCrmAudiencePurchaseEvent
          .updateMany({
            where: { id: activeEventId },
            data: { availableAt: new Date(Date.now() + RECOVERY_MS) },
          })
          .then(() => true)
          .catch(() => false);
        this.schedule(deferred ? 250 : RECOVERY_MS);
      } else {
        this.schedule(RECOVERY_MS);
      }
    } finally {
      this.running = false;
      if (this.wakePending && !this.stopped) {
        this.wakePending = false;
        void this.drain();
      } else if (fullBatch) this.schedule(250);
    }
  }
}
