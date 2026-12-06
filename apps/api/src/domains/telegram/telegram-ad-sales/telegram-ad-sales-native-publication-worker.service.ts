import { randomUUID } from 'node:crypto';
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
import { TelegramAdSalesPlacementNativePublicationService } from './telegram-ad-sales-placement-native-publication.service';
import {
  claimNativePublicationDue,
  findNextNativePublicationWakeAt,
  NATIVE_PUBLICATION_LINEAGE_WAKE_KEY,
  settleNativePublicationDueFailure,
  recoverUnarmedNativePublicationDue,
} from './telegram-ad-sales-native-publication-due.store';

@Injectable()
export class TelegramAdSalesNativePublicationWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(
    TelegramAdSalesNativePublicationWorker.name,
  );
  private readonly owner = randomUUID();
  private active = false;
  private stopped = false;
  private listening = false;
  private recovering = true;
  private readonly driver = new TelegramImportDueWorker(
    () => this.processNext(),
    () => findNextNativePublicationWakeAt(this.prisma),
    () => this.logger.warn('Native publication verification queue unavailable'),
  );
  private readonly onHandoff = () => {
    this.recovering = true;
    // The shared driver owns the actual handoff wake.
  };
  private readonly onChanged = (key: string) => {
    if (key === NATIVE_PUBLICATION_LINEAGE_WAKE_KEY) this.wake();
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
          if ((await recoverUnarmedNativePublicationDue(this.prisma)) === 100) {
            this.recovering = true;
            this.wake();
          }
        } catch (error) {
          this.recovering = true;
          throw error;
        }
      }
      if (this.stopped) return false;
      const claim = await claimNativePublicationDue(this.prisma, this.owner);
      if (!claim) return false;
      try {
        if (!this.stopped) {
          const context = ContextIdFactory.create();
          this.moduleRef.registerRequestByContextId(
            {
              headers: { 'x-workspace-id': claim.workspaceId },
              user: { sub: claim.actorUserId },
            },
            context,
          );
          const service = await this.moduleRef.resolve(
            TelegramAdSalesPlacementNativePublicationService,
            context,
            { strict: false },
          );
          await service.verifyDue(claim, () => this.stopped);
        } else {
          await this.prisma.$transaction((tx) =>
            settleNativePublicationDueFailure(tx, claim),
          );
        }
      } catch {
        await this.prisma.$transaction((tx) =>
          settleNativePublicationDueFailure(tx, claim),
        );
      }
      return true;
    } finally {
      this.active = false;
    }
  }
}
