import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramImportDueWorker } from '../telegram-channels/telegram-import-due-worker';
import { TelegramAdSaleBotNotificationService } from './telegram-ad-sale-bot-notification.service';
import {
  NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
  NATIVE_CONFIRMATION_RECOVERY_WAKE_KEY,
  recoverProtectedConfirmationDue,
  findNextNativePublicationNotificationDueAt,
  readNextNativePublicationNotification,
} from './telegram-ad-sales-native-publication-notification.store';

@Injectable()
export class TelegramAdSalesNativePublicationNotificationWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(
    TelegramAdSalesNativePublicationNotificationWorker.name,
  );
  private active = false;
  private stopped = false;
  private listening = false;
  private recovering = true;
  private readonly driver = new TelegramImportDueWorker(
    () => this.processNext(),
    () => findNextNativePublicationNotificationDueAt(this.prisma),
    () => this.logger.warn('Native publication notification queue unavailable'),
  );
  private readonly onHandoff = () => {
    this.recovering = true;
  };
  private readonly onChanged = (key: string) => {
    if (key === NATIVE_CONFIRMATION_RECOVERY_WAKE_KEY) this.recovering = true;
    if (
      key === NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY ||
      key === NATIVE_CONFIRMATION_RECOVERY_WAKE_KEY
    )
      this.wake();
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onApplicationBootstrap() {
    if (this.stopped || this.listening || isLocalTelegramBotRuntime()) return;
    this.listening = true;
    scheduledTaskWakeNotifier.on('changed', this.onChanged);
    scheduledTaskWakeNotifier.on('rolling-handoff', this.onHandoff);
    this.driver.start();
  }

  onApplicationShutdown() {
    this.stopped = true;
    if (this.listening) {
      scheduledTaskWakeNotifier.off('changed', this.onChanged);
      scheduledTaskWakeNotifier.off('rolling-handoff', this.onHandoff);
      this.listening = false;
    }
    this.driver.stop();
  }

  wake() {
    if (!this.stopped && !isLocalTelegramBotRuntime()) this.driver.wake();
  }

  async processNext(): Promise<boolean> {
    if (this.stopped || this.active || isLocalTelegramBotRuntime())
      return false;
    this.active = true;
    try {
      if (this.recovering) {
        this.recovering = false;
        try {
          const scheduled = await recoverProtectedConfirmationDue(
            this.prisma,
            'SCHEDULED',
          );
          const published = await recoverProtectedConfirmationDue(
            this.prisma,
            'PUBLISHED',
          );
          if (scheduled === 100 || published === 100) {
            this.recovering = true;
            this.wake();
          }
        } catch (error) {
          this.recovering = true;
          throw error;
        }
      }
      if (this.stopped) return false;
      const candidate = await readNextNativePublicationNotification(
        this.prisma,
      );
      if (!candidate || this.stopped) return false;
      const context = ContextIdFactory.create();
      this.moduleRef.registerRequestByContextId(
        {
          headers: { 'x-workspace-id': candidate.workspaceId },
          ...(candidate.createdByUserId && {
            user: { sub: candidate.createdByUserId },
          }),
        },
        context,
      );
      const service = await this.moduleRef.resolve(
        TelegramAdSaleBotNotificationService,
        context,
        { strict: false },
      );
      await service.deliverNativePublicationNotification(
        {
          saleId: candidate.saleId,
          workspaceId: candidate.workspaceId,
          kind: candidate.kind,
        },
        () => this.stopped,
      );
      return true;
    } finally {
      this.active = false;
    }
  }
}
