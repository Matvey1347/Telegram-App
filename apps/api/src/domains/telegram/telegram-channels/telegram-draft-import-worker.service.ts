import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import type { TelegramDraftImportItem } from '@telegram-system/shared';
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
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import { TelegramContentHypothesesService } from './telegram-content-hypotheses.service';
import { writePostHypothesisLinks } from './telegram-content-hypothesis-links';
import { resolveUnifiedImportHypothesisIconId } from './telegram-unified-import-icon';
import {
  type DraftImportStage,
  draftImportDependency,
} from './telegram-draft-import-stage';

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
    const item = operation.item as unknown as DraftImportStage | null;
    if (
      !item ||
      (!['CREATE', 'UPDATE', 'DELETE'].includes(item.action) &&
        !(item.kind === 'HYPOTHESIS' && item.action === 'ARCHIVE')) ||
      (item.kind && !['POST', 'GROUP', 'HYPOTHESIS'].includes(item.kind)) ||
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
    item: DraftImportStage,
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
    if (item.kind === 'GROUP') {
      const groups = await this.moduleRef.resolve(
        TelegramPostGroupsService,
        contextId,
        { strict: false },
      );
      assertActive();
      if (item.action === 'UPDATE') {
        const expectedRevision = new Date(item.expectedRevision ?? '');
        if (!item.id || item.imported || !Number.isFinite(+expectedRevision))
          throw new BadRequestException('Invalid group update item');
        await groups.updatePostGroup(
          operation.actorUserId,
          item.id,
          { title: item.title, icon: item.icon },
          {
            channelId: operation.channelId,
            expectedRevision,
            onUpdated: (tx, entityId) => {
              assertActive();
              return checkpointDraftImportItem(tx, operation, {
                ref: item.ref,
                status: 'GROUP_UPDATED',
                entityId,
              });
            },
          },
        );
        return;
      }
      if (item.action !== 'CREATE' || !item.title || item.id || item.imported)
        throw new BadRequestException('Invalid group import item');
      await groups.createPostGroup(
        operation.actorUserId,
        {
          telegramChannelId: operation.channelId,
          title: item.title,
          icon: item.icon,
        },
        (tx, entityId) => {
          assertActive();
          return checkpointDraftImportItem(tx, operation, {
            ref: item.ref,
            status: 'GROUP_CREATED',
            entityId,
          });
        },
      );
      return;
    }
    if (item.kind === 'HYPOTHESIS') {
      const hypotheses = await this.moduleRef.resolve(
        TelegramContentHypothesesService,
        contextId,
        { strict: false },
      );
      if (item.action === 'UPDATE' || item.action === 'ARCHIVE') {
        const expectedRevision = new Date(item.expectedRevision ?? '');
        if (
          !item.id ||
          item.imported ||
          !Number.isFinite(+expectedRevision) ||
          (item.value?.postIds !== undefined &&
            (!Array.isArray(item.value.postIds) ||
              !Array.isArray(item.expectedPostIds)))
        )
          throw new BadRequestException('Invalid hypothesis update item');
        const archived =
          item.action === 'ARCHIVE' && !item.value?.name
            ? await this.prisma.telegramContentHypothesis.findFirstOrThrow({
                where: {
                  id: item.id,
                  workspaceId: operation.workspaceId,
                  telegramChannelId: operation.channelId,
                  updatedAt: expectedRevision,
                },
                select: {
                  name: true,
                  description: true,
                  iconId: true,
                  conclusion: true,
                },
              })
            : null;
        const merged = {
          ...archived,
          ...item.value,
          name: item.value?.name ?? archived?.name,
        };
        if (!merged.name)
          throw new BadRequestException('Hypothesis name is required');
        const name = merged.name;
        assertActive();
        await hypotheses.update(
          operation.actorUserId,
          operation.channelId,
          item.id,
          {
            ...merged,
            name,
            status: item.action === 'ARCHIVE' ? 'ARCHIVED' : item.value?.status,
          },
          {
            expectedRevision,
            expectedPostIds: item.expectedPostIds,
            resolveIcon: (tx) =>
              resolveUnifiedImportHypothesisIconId(
                tx,
                operation.workspaceId,
                operation.actorUserId,
                item.icon,
                merged.iconId,
                name,
              ),
            onUpdated: (tx, entityId) => {
              assertActive();
              return checkpointDraftImportItem(tx, operation, {
                ref: item.ref,
                status: 'HYPOTHESIS_UPDATED',
                entityId,
              });
            },
          },
        );
        return;
      }
      if (item.action !== 'CREATE' || !item.value || item.id || item.imported)
        throw new BadRequestException('Invalid hypothesis import item');
      const value = item.value;
      assertActive();
      await hypotheses.create(
        operation.actorUserId,
        operation.channelId,
        value,
        {
          resolveIcon: (tx) =>
            resolveUnifiedImportHypothesisIconId(
              tx,
              operation.workspaceId,
              operation.actorUserId,
              item.icon,
              undefined,
              value.name,
            ),
          onCreated: (tx, entityId) => {
            assertActive();
            return checkpointDraftImportItem(tx, operation, {
              ref: item.ref,
              status: 'HYPOTHESIS_CREATED',
              entityId,
            });
          },
        },
      );
      return;
    }
    if (item.action === 'DELETE') {
      const expectedRevision = new Date(item.expectedRevision ?? '');
      if (!item.id || item.imported || !Number.isFinite(+expectedRevision))
        throw new BadRequestException('Invalid draft deletion item');
      const moves = await this.moduleRef.resolve(
        TelegramManagedPostMoveService,
        contextId,
        { strict: false },
      );
      assertActive();
      await moves.deleteManagedPost(
        operation.actorUserId,
        operation.channelId,
        item.id,
        {
          expectedRevision,
          onDeleted: (tx, postId) => {
            assertActive();
            return checkpointDraftImportItem(tx, operation, {
              ref: item.ref,
              status: 'DELETED',
              postId,
            });
          },
        },
      );
      return;
    }
    const completed = operation.items as unknown as TelegramDraftImportItem[];
    const hypotheses = (item.hypothesisRefs ?? []).map((ref) =>
      draftImportDependency(completed, ref, 'HYPOTHESIS_CREATED'),
    );
    if (hypotheses.some((id) => !id))
      throw new BadRequestException('A related import item failed');
    if (item.action === 'UPDATE') {
      if (item.imported || item.groupRef)
        throw new BadRequestException('Invalid draft update item');
      if (
        Array.isArray(item.hypothesisRefs) &&
        !Array.isArray(item.expectedHypothesisIds)
      )
        throw new BadRequestException('Missing confirmed hypothesis links');
      const expectedRevision = new Date(item.expectedRevision ?? '');
      if (!item.id || !Number.isFinite(+expectedRevision))
        throw new DraftImportAccessRevoked();
      const history = await this.moduleRef.resolve(
        TelegramManagedPostHistoryService,
        contextId,
        { strict: false },
      );
      assertActive();
      await history.updateManagedPost(
        operation.actorUserId,
        operation.channelId,
        item.id,
        {
          title: item.title,
          icon: item.icon,
          text: item.text ?? undefined,
          imageUrls: item.imageUrls,
        },
        {
          draftOnly: true,
          expectedRevision,
          ...(item.editorial && { editorial: item.editorial }),
          draftImport: {
            beforeUpdate: assertActive,
            onUpdated: async (tx, postId) => {
              assertActive();
              if (Array.isArray(item.hypothesisRefs))
                await writePostHypothesisLinks(
                  tx,
                  {
                    workspaceId: operation.workspaceId,
                    channelId: operation.channelId,
                    postId,
                  },
                  hypotheses as string[],
                  item.expectedHypothesisIds,
                );
              assertActive();
              return checkpointDraftImportItem(tx, operation, {
                ref: item.ref,
                status: 'UPDATED',
                postId,
                ...(Array.isArray(item.hypothesisRefs) && {
                  hypothesesChanged: true as const,
                }),
              });
            },
          },
        },
      );
      return;
    }
    const drafts = await this.moduleRef.resolve(
      TelegramManagedPostCommandService,
      contextId,
      { strict: false },
    );
    if (item.action !== 'CREATE' || item.id || !item.title || item.imported)
      throw new BadRequestException('Invalid draft import item');
    const groupId = item.groupRef
      ? draftImportDependency(completed, item.groupRef, 'GROUP_CREATED')
      : undefined;
    if (item.groupRef && !groupId)
      throw new BadRequestException('A related import item failed');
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
        ...(groupId && { groupId }),
        ...(item.editorial && { editorial: item.editorial }),
        beforeCreate: async () => assertActive(),
        onCreated: async (tx, postId) => {
          assertActive();
          if (hypotheses.length)
            await writePostHypothesisLinks(
              tx,
              {
                workspaceId: operation.workspaceId,
                channelId: operation.channelId,
                postId,
              },
              hypotheses as string[],
            );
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
