import {
  HttpException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import {
  isDurableTelegramDraftImport,
  type TelegramUnifiedImportManifest,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  checkpointDraftImportItem,
  claimDraftImportItem,
  DRAFT_IMPORT_MAX_ATTEMPTS,
  DraftImportAccessRevoked,
  type DraftImportClaim,
  DraftImportClaimLost,
  nextDraftImportDue,
} from './telegram-draft-import-store';
import { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';

const ITEMS_PER_DRAIN = 8;
const MIN_WAKE_MS = 250;
const MIN_RECOVERY_MS = 2_000;
const MAX_RECOVERY_MS = 60_000;
const MAX_TIMER_MS = 2_147_483_647;

@Injectable()
export class TelegramDraftImportWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramDraftImportWorker.name);
  private timer?: NodeJS.Timeout;
  private draining = false;
  private wakeRequested = false;
  private stopped = false;
  private recoveryDelay = MIN_RECOVERY_MS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onApplicationBootstrap() {
    this.wake();
  }

  onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  wake() {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.draining) {
      this.wakeRequested = true;
      return;
    }
    this.draining = true;
    void this.drain()
      .catch(() => {
        this.logger.warn('Could not process queued draft import work');
        this.arm(this.recoveryDelay);
        this.recoveryDelay = Math.min(this.recoveryDelay * 2, MAX_RECOVERY_MS);
      })
      .finally(() => {
        this.draining = false;
        if (this.wakeRequested) {
          this.wakeRequested = false;
          this.wake();
        }
      });
  }

  private async drain() {
    for (let count = 0; count < ITEMS_PER_DRAIN && !this.stopped; count += 1) {
      if (!(await this.processNext())) break;
    }
    if (this.stopped) return;
    const earliest = await nextDraftImportDue(this.prisma);
    this.recoveryDelay = MIN_RECOVERY_MS;
    if (earliest) this.arm(earliest.getTime() - Date.now());
  }

  private arm(delay: number) {
    if (this.stopped) return;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        this.wake();
      },
      Math.min(MAX_TIMER_MS, Math.max(MIN_WAKE_MS, delay)),
    );
    this.timer.unref?.();
  }

  async processNext(): Promise<boolean> {
    if (this.stopped) return false;
    const operation = await claimDraftImportItem(this.prisma);
    if (!operation) return false;
    const item = operation.item as unknown as
      | NonNullable<TelegramUnifiedImportManifest['posts']>[number]
      | null;
    if (
      !item ||
      !isDurableTelegramDraftImport({ version: 1, posts: [item] }) ||
      operation.attempts > DRAFT_IMPORT_MAX_ATTEMPTS
    ) {
      await this.recordFailure(
        operation,
        item?.ref ?? `item-${operation.cursor + 1}`,
        new Error('Draft import retry limit reached'),
        true,
      );
      return true;
    }

    try {
      const contextId = ContextIdFactory.create();
      this.moduleRef.registerRequestByContextId(
        {
          headers: { 'x-workspace-id': operation.workspaceId },
          user: { sub: operation.actorUserId },
        },
        contextId,
      );
      const drafts = await this.moduleRef.resolve(
        TelegramManagedPostCommandService,
        contextId,
        { strict: false },
      );
      await drafts.createManagedPost(
        operation.actorUserId,
        operation.channelId,
        {
          title: item.title!,
          icon: item.icon,
          text: item.text ?? undefined,
          imageUrls: item.imageUrls,
        },
        {
          ...(item.editorial && { editorial: item.editorial }),
          onCreated: (tx, postId) =>
            checkpointDraftImportItem(tx, operation, {
              ref: item.ref,
              status: 'CREATED',
              postId,
            }),
        },
      );
    } catch (error) {
      if (!(error instanceof DraftImportClaimLost))
        await this.recordFailure(operation, item.ref, error);
    }
    return true;
  }

  private async recordFailure(
    operation: DraftImportClaim,
    ref: string,
    error: unknown,
    exhausted = false,
  ) {
    const httpStatus =
      error instanceof HttpException ? error.getStatus() : undefined;
    const accessRevoked =
      error instanceof DraftImportAccessRevoked ||
      httpStatus === 403 ||
      httpStatus === 404;
    const confirmedFailure =
      accessRevoked ||
      (httpStatus !== undefined && httpStatus < 500 && httpStatus !== 429);
    const retry =
      !confirmedFailure &&
      !exhausted &&
      operation.attempts < DRAFT_IMPORT_MAX_ATTEMPTS;
    const message = accessRevoked
      ? 'Access to the draft channel changed.'
      : confirmedFailure
        ? 'Draft validation failed.'
        : 'Could not create the draft after retrying.';
    try {
      // If the original transaction committed and its response was lost,
      // its cursor/token already changed. The fenced check leaves it alone.
      await this.prisma.$transaction((tx) =>
        checkpointDraftImportItem(
          tx,
          operation,
          retry
            ? { retryAfterMs: 1_000 * 2 ** (operation.attempts - 1) }
            : { ref, status: 'FAILED', error: message },
        ),
      );
    } catch (checkpointError) {
      if (!(checkpointError instanceof DraftImportClaimLost))
        throw checkpointError;
    }
  }
}
