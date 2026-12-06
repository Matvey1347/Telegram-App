import { Injectable } from '@nestjs/common';
import {
  TelegramManagedPostStatus,
  TelegramPostBatchDeliveryStatus,
  type TelegramSourceType,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import { requiresNativeTelegramRichMessage } from '@api/telegram/shared/markup/telegram-markup';
import {
  managedPostRequiresBotApi,
  selectManagedPostPublishingSource,
} from './managed-post-publishing-source';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import {
  assertLivePostBatchClaim,
  PostBatchClaimLost,
  TelegramPostBatchClaimLeaseService,
} from './telegram-post-batch-claim-lease.service';
import { postBatchSourceCapabilityFailure } from './telegram-post-batch-source-policy';
import type { ClaimedPostBatchDelivery } from './telegram-post-batch-lifecycle.utils';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { DeferredManagedPostSendError } from './telegram-managed-post-send-journal.service';

const LEGACY_PENDING = 'POST_BATCH_REMOTE_SIDE_EFFECT_PENDING';
const JOURNALED_PENDING = 'POST_BATCH_JOURNALED_SIDE_EFFECT_PENDING';
const DEADLINE_MS = 30_000;

export class AmbiguousPostBatchPublicationError extends Error {}
export class UnsettledPostBatchPublicationError extends Error {
  readonly retryAt = new Date(Date.now() + 5 * 60_000);
  constructor() {
    super(
      'Telegram publication outcome remains uncertain; no resend is permitted.',
    );
  }
}

type SourceCache = Map<
  string,
  ReturnType<TelegramSourceAccessService['sourcesForChannel']>
>;

@Injectable()
export class TelegramPostBatchPublicationRunnerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly publication: TelegramManagedPostPublicationService,
    private readonly sourceAccess: TelegramSourceAccessService,
    private readonly lease: TelegramPostBatchClaimLeaseService,
  ) {}

  async run(delivery: ClaimedPostBatchDelivery, sourceCache: SourceCache) {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    // Until the live read proves a fresh non-send, a previous attempt may
    // already have produced durable evidence. A timeout is then uncertain.
    let definiteNonSend = false;
    try {
      return await Promise.race([
        this.lease.runWithClaims(
          [delivery],
          TelegramPostBatchDeliveryStatus.PUBLISHING,
          () =>
            this.runClaimed(
              delivery,
              sourceCache,
              controller.signal,
              (value) => {
                definiteNonSend = value;
              },
            ).catch((error: unknown) => this.classifyFailure(delivery, error)),
          controller.signal,
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(
              definiteNonSend
                ? new Error(
                    'Post batch publication preflight deadline exceeded before send.',
                  )
                : new UnsettledPostBatchPublicationError(),
            );
          }, DEADLINE_MS);
          timer.unref?.();
        }),
      ]);
    } catch (error) {
      if (error instanceof PostBatchClaimLost) return { held: false as const };
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async runClaimed(
    delivery: ClaimedPostBatchDelivery,
    sourceCache: SourceCache,
    signal: AbortSignal,
    setDefiniteNonSend: (value: boolean) => void,
  ) {
    signal.throwIfAborted();
    const managed = await this.readPost(delivery);
    if (!managed) throw new Error('Managed post is no longer available');
    const evidence = await this.readJournal(delivery);
    if (managed.status === TelegramManagedPostStatus.PUBLISHED) {
      this.assertPublishedEvidence(managed, evidence);
      return managed;
    }
    const pinned = this.pinnedSource(managed, evidence);
    setDefiniteNonSend(
      !evidence.length &&
        !managed.deliveryClaimOwner &&
        !managed.lastError &&
        managed.status === TelegramManagedPostStatus.SCHEDULED,
    );

    const sourceKey = `${delivery.workspaceId}:${delivery.telegramChannelId}`;
    let sourcePromise = sourceCache.get(sourceKey);
    if (!sourcePromise) {
      sourcePromise = this.sourceAccess.sourcesForChannel(
        delivery.workspaceId,
        delivery.telegramChannelId,
      );
      sourceCache.set(sourceKey, sourcePromise);
    }
    const sources = await sourcePromise;
    signal.throwIfAborted();
    const requiresBotApi = managedPostRequiresBotApi({
      hasInlineButtons: Boolean(
        normalizeTelegramPostButtonRows(managed.buttonRows).length,
      ),
      requiresRichMessage: requiresNativeTelegramRichMessage(
        managed.text ?? '',
      ),
      isAdvertisingPost: false,
      existingSourceType: managed.sourceType,
      hasExistingPublication: false,
    });
    const failure = postBatchSourceCapabilityFailure({
      deleteAfterHours: delivery.deleteAfterHours,
      requiresPublishing: true,
      requiresBotApi,
      sources,
    });
    if (failure) throw new Error(failure);
    const eligible = pinned
      ? sources.filter(
          (source) =>
            source.sourceId === pinned.sourceId &&
            source.sourceType === pinned.sourceType,
        )
      : sources;
    const source = selectManagedPostPublishingSource(eligible, {
      requiresBotApi,
    });
    if (!source)
      throw new Error('The admitted Telegram publishing source is unavailable');

    const bound = await this.prisma.$transaction(async (tx) => {
      const { claimExpiresAt } = await assertLivePostBatchClaim(
        tx,
        delivery,
        'PUBLISHING',
      );
      signal.throwIfAborted();
      const fresh = await tx.telegramManagedPost.findFirst({
        where: {
          id: delivery.managedPostId,
          workspaceId: delivery.workspaceId,
          telegramChannelId: delivery.telegramChannelId,
          postBatchDelivery: {
            is: { id: delivery.id, workspaceId: delivery.workspaceId },
          },
        },
        select: {
          status: true,
          publishedAt: true,
          updatedAt: true,
          telegramMessageIds: true,
          telegramRemoteStatus: true,
          deliveryClaimOwner: true,
        },
      });
      // A delayed previous sender may have saved additional evidence during
      // source preflight. Re-read before binding this attempt.
      const latest = await tx.telegramManagedPostSendOperation.findMany({
        where: {
          postId: delivery.managedPostId,
          workspaceId: delivery.workspaceId,
          channelId: delivery.telegramChannelId,
        },
        orderBy: { ordinal: 'asc' },
        select: journalSelect,
      });
      if (fresh?.status === TelegramManagedPostStatus.PUBLISHED) {
        this.assertPublishedEvidence(fresh, latest);
        return false;
      }
      if (!fresh || fresh.updatedAt.getTime() !== managed.updatedAt.getTime())
        throw new PostBatchClaimLost();
      const latestPinned = this.pinnedSource(managed, latest);
      if (
        latestPinned &&
        (latestPinned.sourceId !== source.sourceId ||
          latestPinned.sourceType !== source.sourceType)
      )
        throw new AmbiguousPostBatchPublicationError(
          'Telegram publication sender evidence changed.',
        );
      const marked = await tx.telegramManagedPost.updateMany({
        where: {
          id: delivery.managedPostId,
          workspaceId: delivery.workspaceId,
          telegramChannelId: delivery.telegramChannelId,
          scheduleMode: 'BATCH',
          updatedAt: managed.updatedAt,
          status: { in: ['SCHEDULED', 'FAILED', 'PUBLISHING'] },
          postBatchDelivery: {
            is: { id: delivery.id, claimOwner: delivery.claimOwner },
          },
        },
        data: {
          status: 'PUBLISHING',
          sourceType: source.sourceType,
          sourceId: source.sourceId,
          deliveryClaimOwner: delivery.claimOwner,
          deliveryClaimExpiresAt: claimExpiresAt,
          lastError: JOURNALED_PENDING,
        },
      });
      if (marked.count !== 1) throw new PostBatchClaimLost();
      return true;
    });
    if (!bound) return this.published(delivery);

    setDefiniteNonSend(false);
    signal.throwIfAborted();
    const context = {
      postId: delivery.managedPostId,
      owner: delivery.claimOwner,
      signal,
      batch: {
        id: delivery.id,
        workspaceId: delivery.workspaceId,
        channelId: delivery.telegramChannelId,
        claimOwner: delivery.claimOwner,
        sourceId: source.sourceId,
        sourceType: source.sourceType,
      },
    };
    try {
      await managedPostDeliveryContext.run(context, () =>
        this.publication.publishBatchManagedPost(
          delivery.workspaceId,
          delivery.telegramChannelId,
          delivery.managedPostId,
          delivery.longTextMode === 'CAPTION_THEN_TEXT'
            ? 'CAPTION_THEN_TEXT'
            : 'IMAGES_THEN_TEXT',
        ),
      );
      signal.throwIfAborted();
      return this.published(delivery);
    } catch (error) {
      if (!signal.aborted) {
        await this.prisma.$transaction(async (tx) => {
          await assertLivePostBatchClaim(tx, delivery, 'PUBLISHING');
          signal.throwIfAborted();
          await tx.telegramManagedPost.updateMany({
            where: {
              id: delivery.managedPostId,
              workspaceId: delivery.workspaceId,
              telegramChannelId: delivery.telegramChannelId,
              scheduleMode: 'BATCH',
              status: { in: ['PUBLISHING', 'FAILED'] },
              deliveryClaimOwner: delivery.claimOwner,
              postBatchDelivery: {
                is: { id: delivery.id, claimOwner: delivery.claimOwner },
              },
            },
            data: { status: 'FAILED', lastError: JOURNALED_PENDING },
          });
        });
      }
      throw error;
    }
  }

  private async classifyFailure(
    delivery: ClaimedPostBatchDelivery,
    error: unknown,
  ): Promise<never> {
    if (
      error instanceof PostBatchClaimLost ||
      error instanceof UnsettledPostBatchPublicationError ||
      error instanceof AmbiguousPostBatchPublicationError ||
      error instanceof DeferredManagedPostSendError
    )
      throw error;
    // The publisher may wrap a transport/journal exception in an HTTP error.
    // Persisted status, not its JavaScript error class, determines recovery.
    const evidence = await this.readJournal(delivery).catch(() => {
      throw new UnsettledPostBatchPublicationError();
    });
    if (
      evidence.some(
        (row) => row.status === 'STARTED' || row.status === 'UNKNOWN',
      )
    )
      throw new UnsettledPostBatchPublicationError();
    const blocked = evidence.find((row) => row.status === 'BLOCKED');
    if (blocked) throw new DeferredManagedPostSendError(blocked.id, null);
    const deferred = evidence.find(
      (row) => row.status === 'REJECTED' && row.retryAt,
    );
    if (deferred)
      throw new DeferredManagedPostSendError(deferred.id, deferred.retryAt);
    // ACKed prefixes/full plans must remain recoverable even on the final
    // nominal attempt; projection failure is not a confirmed send failure.
    if (evidence.some((row) => row.status === 'ACKED'))
      throw new UnsettledPostBatchPublicationError();
    throw error;
  }

  private pinnedSource(
    managed: NonNullable<
      Awaited<ReturnType<TelegramPostBatchPublicationRunnerService['readPost']>>
    >,
    evidence: Awaited<
      ReturnType<TelegramPostBatchPublicationRunnerService['readJournal']>
    >,
  ): { sourceId: string; sourceType: TelegramSourceType } | null {
    if (
      evidence.some(
        (row) => row.status === 'STARTED' || row.status === 'UNKNOWN',
      )
    )
      throw new UnsettledPostBatchPublicationError();
    const blocked = evidence.find((row) => row.status === 'BLOCKED');
    if (blocked) throw new DeferredManagedPostSendError(blocked.id, null);
    const deferred = evidence.find(
      (row) =>
        row.status === 'REJECTED' && row.retryAt && row.retryAt > new Date(),
    );
    if (deferred)
      throw new DeferredManagedPostSendError(deferred.id, deferred.retryAt);
    const first = evidence[0];
    if (!first) {
      // Historical marker/remote prefix without the immutable journal cannot
      // establish a definite non-send. New owner-bound marker is journal-aware.
      if (
        managed.lastError === LEGACY_PENDING ||
        managed.telegramMessageIds.length ||
        (managed.status === 'PUBLISHING' && !managed.deliveryClaimOwner)
      )
        throw new AmbiguousPostBatchPublicationError(
          'Previous Telegram publication has no durable effect receipt; verification is required.',
        );
      if (managed.deliveryClaimOwner && managed.sourceId && managed.sourceType)
        return { sourceId: managed.sourceId, sourceType: managed.sourceType };
      return null;
    }
    if (
      evidence.some(
        (row) =>
          row.sourceId !== first.sourceId ||
          row.sourceType !== first.sourceType,
      )
    )
      throw new AmbiguousPostBatchPublicationError(
        'Telegram publication source evidence is inconsistent.',
      );
    return { sourceId: first.sourceId, sourceType: first.sourceType };
  }

  private assertPublishedEvidence(
    published: {
      telegramMessageIds: string[];
      telegramRemoteStatus: string;
      deliveryClaimOwner: string | null;
    },
    evidence: Awaited<
      ReturnType<TelegramPostBatchPublicationRunnerService['readJournal']>
    >,
  ) {
    const { telegramMessageIds: messageIds, telegramRemoteStatus } = published;
    if (!messageIds.length || telegramRemoteStatus !== 'PUBLISHED')
      throw new AmbiguousPostBatchPublicationError(
        'Published post has no confirmed Telegram message identity.',
      );
    // Historical, already-projected posts may predate the operation journal.
    if (!evidence.length) {
      if (published.deliveryClaimOwner)
        throw new AmbiguousPostBatchPublicationError(
          'Claimed publication is missing its durable Telegram receipt.',
        );
      return;
    }
    if (
      evidence.some(
        (row) => row.status === 'STARTED' || row.status === 'UNKNOWN',
      )
    )
      throw new UnsettledPostBatchPublicationError();
    const confirmed = evidence.flatMap((row) => row.messageIds);
    if (
      evidence.some(
        (row) =>
          row.status !== 'ACKED' ||
          row.sourceId !== evidence[0].sourceId ||
          row.sourceType !== evidence[0].sourceType,
      ) ||
      confirmed.length !== messageIds.length ||
      confirmed.some((id, index) => id !== messageIds[index])
    )
      throw new AmbiguousPostBatchPublicationError(
        'Published managed post does not match its durable Telegram receipts.',
      );
  }

  private readJournal(delivery: ClaimedPostBatchDelivery) {
    return this.prisma.telegramManagedPostSendOperation.findMany({
      where: {
        postId: delivery.managedPostId,
        workspaceId: delivery.workspaceId,
        channelId: delivery.telegramChannelId,
      },
      orderBy: { ordinal: 'asc' },
      select: journalSelect,
    });
  }

  private readPost(delivery: ClaimedPostBatchDelivery) {
    return this.prisma.telegramManagedPost.findFirst({
      where: {
        id: delivery.managedPostId,
        workspaceId: delivery.workspaceId,
        telegramChannelId: delivery.telegramChannelId,
        postBatchDelivery: {
          is: { id: delivery.id, workspaceId: delivery.workspaceId },
        },
      },
      select: {
        status: true,
        publishedAt: true,
        updatedAt: true,
        sourceType: true,
        sourceId: true,
        text: true,
        buttonRows: true,
        telegramMessageIds: true,
        telegramRemoteStatus: true,
        lastError: true,
        deliveryClaimOwner: true,
      },
    });
  }

  private published(delivery: ClaimedPostBatchDelivery) {
    return this.prisma.telegramManagedPost.findFirst({
      where: {
        id: delivery.managedPostId,
        workspaceId: delivery.workspaceId,
        telegramChannelId: delivery.telegramChannelId,
      },
      select: { publishedAt: true, status: true },
    });
  }
}

const journalSelect = {
  id: true,
  status: true,
  sourceId: true,
  sourceType: true,
  retryAt: true,
  messageIds: true,
} as const;
