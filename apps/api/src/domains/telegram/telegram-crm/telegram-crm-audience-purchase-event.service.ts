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
  private backlogTimer?: NodeJS.Timeout;
  private unsubscribe?: () => void;
  private running = false;
  private stopped = false;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap() {
    this.unsubscribe = onAudienceRepairWake(() => {
      void this.drain();
    });
    this.timer = setInterval(() => {
      void this.drain();
    }, RECOVERY_MS);
    this.timer.unref();
    void this.drain();
  }

  onModuleDestroy() {
    this.stopped = true;
    this.unsubscribe?.();
    if (this.timer) clearInterval(this.timer);
    if (this.backlogTimer) clearTimeout(this.backlogTimer);
  }

  async drain() {
    if (this.running || this.stopped) return;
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
            WHERE "availableAt" <= CURRENT_TIMESTAMP
            ORDER BY "availableAt", "createdAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1
          `;
          if (!event) return false;
          activeEventId = event.id;
          await lockCrmTagSettings(tx, event.workspaceId);
          const contact = await tx.telegramAdvertiser.findFirst({
            where: { id: event.advertiserId, workspaceId: event.workspaceId },
            select: { id: true },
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
          if (contact && audienceSide(tag) && !existing) {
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
        if (!processed) return;
        fullBatch = i === BATCH_SIZE - 1;
      }
    } catch {
      this.logger.warn(
        'CRM purchase audience event failed; it will be retried',
      );
      if (activeEventId) {
        await this.prisma.telegramCrmAudiencePurchaseEvent
          .updateMany({
            where: { id: activeEventId },
            data: { availableAt: new Date(Date.now() + RECOVERY_MS) },
          })
          .catch(() => undefined);
      }
    } finally {
      this.running = false;
      if (fullBatch && !this.stopped && !this.backlogTimer) {
        this.backlogTimer = setTimeout(() => {
          this.backlogTimer = undefined;
          void this.drain();
        }, 250);
        this.backlogTimer.unref();
      }
    }
  }
}
