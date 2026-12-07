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
import { TelegramImportDueWorker } from './telegram-import-due-worker';
import { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';
import { TelegramManagedPostHistoryService } from './telegram-managed-post-history.service';

type DraftImportManifestItem = NonNullable<TelegramUnifiedImportManifest['posts']>[number] & { expectedRevision?: string };

@Injectable()
export class TelegramDraftImportWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramDraftImportWorker.name);
  private stopped = false;
  private readonly dueWorker = new TelegramImportDueWorker(
    () => this.processNext(),
    () => nextDraftImportDue(this.prisma),
    () => this.logger.warn('Could not process queued draft import work'),
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onApplicationBootstrap() {
    this.dueWorker.start();
  }

  onApplicationShutdown() {
    this.stopped = true;
    this.dueWorker.stop();
  }

  wake() {
    this.dueWorker.wake();
  }

  async processNext(): Promise<boolean> {
    if (this.stopped) return false;
    const operation = await claimDraftImportItem(this.prisma);
    if (!operation) return false;
    const item = operation.item as unknown as
      | DraftImportManifestItem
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

    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.applyDraft(operation, item, controller.signal),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve();
          }, 25_000);
          timer.unref?.();
        }),
      ]);
    } catch (error) {
      if (!(error instanceof DraftImportClaimLost))
        await this.recordFailure(operation, item.ref, error);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return true;
  }

  private async applyDraft(
    operation: DraftImportClaim,
    item: DraftImportManifestItem,
    signal: AbortSignal,
  ) {
    const assertActive = () => {
      if (signal.aborted || this.stopped) throw new DraftImportClaimLost();
    };
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      {
        headers: { 'x-workspace-id': operation.workspaceId },
        user: { sub: operation.actorUserId },
      },
      contextId,
    );
    if (item.action === 'UPDATE') {
      const expectedRevision = new Date(item.expectedRevision ?? '');
      if (!item.id || !Number.isFinite(+expectedRevision))
        throw new DraftImportAccessRevoked();
      const history = await this.moduleRef.resolve(TelegramManagedPostHistoryService, contextId, { strict: false });
      assertActive();
      await history.updateManagedPost(operation.actorUserId, operation.channelId, item.id, {
        title: item.title, icon: item.icon, text: item.text ?? undefined, imageUrls: item.imageUrls,
      }, {
        draftOnly: true, expectedRevision,
        ...(item.editorial && { editorial: item.editorial }),
        draftImport: {
          beforeUpdate: assertActive,
          onUpdated: (tx, postId) => {
            assertActive();
            return checkpointDraftImportItem(tx, operation, { ref: item.ref, status: 'UPDATED', postId });
          },
        },
      });
      return;
    }
    const drafts = await this.moduleRef.resolve(
      TelegramManagedPostCommandService,
      contextId,
      { strict: false },
    );
    assertActive();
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
        beforeCreate: async () => assertActive(),
        onCreated: (tx, postId) => {
          assertActive();
          return checkpointDraftImportItem(tx, operation, {
            ref: item.ref,
            status: 'CREATED',
            postId,
          });
        },
      },
    );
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
