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
import { TelegramImportDueWorker } from '../../telegram/telegram-channels/telegram-import-due-worker';
import { CrossPromotionDirectStageRunner } from './cross-promotion-direct-stage-runner.service';
import {
  claimDirectStage,
  findNextDirectStageDueAt,
} from './cross-promotion-direct-stage.store';

const MAX_ACTIVE_STAGES = 3;
const LEASE_MS = 120_000;
export const DIRECT_PROMOTION_DUE_KEY = 'mutual_promotion.direct_scheduling';

@Injectable()
export class CrossPromotionDirectWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(CrossPromotionDirectWorker.name);
  private readonly owner = randomUUID();
  private active = 0;
  private stopped = false;
  private readonly dueWorker = new TelegramImportDueWorker(
    () => this.processNext(),
    () =>
      this.active >= MAX_ACTIVE_STAGES
        ? Promise.resolve(null)
        : findNextDirectStageDueAt(this.prisma),
    () => this.logger.warn('Direct promotion scheduling queue unavailable'),
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onApplicationBootstrap() {
    if (isLocalTelegramBotRuntime()) return;
    scheduledTaskWakeNotifier.on('changed', this.wakeForKey);
    this.dueWorker.start();
  }

  onApplicationShutdown() {
    this.stopped = true;
    scheduledTaskWakeNotifier.off('changed', this.wakeForKey);
    this.dueWorker.stop();
  }

  private readonly wakeForKey = (key: string) => {
    if (key === DIRECT_PROMOTION_DUE_KEY) this.dueWorker.wake();
  };

  private async processNext() {
    if (this.stopped || this.active >= MAX_ACTIVE_STAGES) return false;
    const stage = await claimDirectStage(this.prisma, this.owner, LEASE_MS);
    if (!stage) return false;
    this.active += 1;
    void this.execute(stage)
      .catch(() =>
        this.logger.warn(
          'Direct promotion stage will recover when its lease expires',
        ),
      )
      .finally(() => {
        this.active -= 1;
        this.dueWorker.wake();
      });
    return true;
  }

  private async execute(
    stage: NonNullable<Awaited<ReturnType<typeof claimDirectStage>>>,
  ) {
    const context = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      {
        headers: { 'x-workspace-id': stage.workspaceId },
        user: { sub: stage.actorUserId },
      },
      context,
    );
    const runner = await this.moduleRef.resolve(
      CrossPromotionDirectStageRunner,
      context,
    );
    await runner.run(stage);
  }
}
