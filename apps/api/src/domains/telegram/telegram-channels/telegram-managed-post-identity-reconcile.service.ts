import {
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostLinkSource,
  TelegramManagedPostOrigin,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  TelegramSourceType,
  type TelegramChannel,
} from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import {
  MANAGED_POST_IDENTITY_RETRY_MS,
  MANAGED_POST_MISSING_IDENTITY_RETRY_MS,
  managedPostIdentityReadyWhere,
} from '../../operations/scheduled-tasks/due-work-predicates';
import { removeConfirmedMissingTelegramImport } from './confirmed-missing-telegram-import';
import {
  loadOverdueSenderQueues,
  markMissedNativeSchedule,
  type SenderQueue,
} from './managed-post-missed-native-schedule';
import { NATIVE_SCHEDULE_MISSING_GRACE_MS } from './telegram-managed-post-rescheduler-repair';
import { publishedIdentityMatches } from './managed-post-identity-sequences';
import {
  selectPublishedIdentityMatch,
  claimedMessageIds,
  loadChannelPeers,
  unclaimedMatch,
} from './managed-post-identity-match';
import type {
  IdentityHistory,
  ManagedPostIdentityMessage,
  TelegramManagedPostIdentityService,
} from './telegram-managed-post-identity.service';

export class TelegramManagedPostIdentityReconcileService {
  constructor(
    private readonly prisma: PrismaService | undefined,
    private readonly identity: TelegramManagedPostIdentityService,
  ) {}

  async reconcile(params: {
    workspaceId: string;
    channelId?: string;
    postId?: string;
    explicit?: boolean;
    publishedOnly?: boolean;
    preserveUnresolved?: boolean;
    loadRemote: (channelId: string, posts: any[]) => Promise<IdentityHistory>;
    /** Scheduled queue of the account that scheduled a post. */
    loadSenderQueue?: (
      channel: TelegramChannel,
      sourceId: string,
    ) => Promise<SenderQueue>;
    /** Channel history from a moment until now, or null when it is partial. */
    loadPublishedSince?: (
      channel: TelegramChannel,
      since: Date,
    ) => Promise<ManagedPostIdentityMessage[] | null>;
    repairDependants: (
      workspaceId: string,
      channelId: string,
      postId: string,
      publishedAt: Date,
    ) => Promise<void>;
  }) {
    if (!this.prisma) throw new Error('Prisma is required for reconciliation');
    const now = new Date();
    let posts = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId: params.workspaceId,
        ...(params.channelId ? { telegramChannelId: params.channelId } : {}),
        ...(params.postId ? { id: params.postId } : {}),
        ...(params.explicit
          ? {
              status: params.publishedOnly
                ? TelegramManagedPostStatus.PUBLISHED
                : { not: TelegramManagedPostStatus.DRAFT },
              ...(params.publishedOnly
                ? {
                    telegramIdVerificationStatus:
                      TelegramManagedPostIdVerificationStatus.UNVERIFIED,
                  }
                : {}),
            }
          : {
              ...managedPostIdentityReadyWhere(now),
            }),
      },
      include: {
        telegramChannel: true,
        sendOperations: {
          where: {
            status: 'ACKED',
            ordinal: 0,
            sourceType: TelegramSourceType.BOT,
          },
          select: { sourceId: true, messageIds: true },
          take: 1,
        },
      },
      // Automatic confirmation gets the existing bounded batch first;
      // PostgreSQL enum order places UNVERIFIED before MISSING. Preserve
      // explicit review ordering and the same per-workspace limit.
      orderBy: [
        ...(!params.explicit
          ? [{ telegramIdVerificationStatus: 'asc' as const }]
          : []),
        { scheduledAt: 'asc' },
        { id: 'asc' },
      ],
      take: params.explicit ? 100 : 25,
    });
    if (!params.explicit && this.prisma.telegramManagedPost.updateMany) {
      const claimed = [] as typeof posts;
      for (const post of posts) {
        const retryMs =
          post.telegramIdVerificationStatus ===
          TelegramManagedPostIdVerificationStatus.MISSING
            ? MANAGED_POST_MISSING_IDENTITY_RETRY_MS
            : MANAGED_POST_IDENTITY_RETRY_MS;
        const claim = await this.prisma.telegramManagedPost.updateMany({
          where: {
            id: post.id,
            telegramIdVerificationStatus: post.telegramIdVerificationStatus,
            OR: [
              { telegramIdLastCheckedAt: null },
              {
                telegramIdLastCheckedAt: {
                  lte: new Date(now.getTime() - retryMs),
                },
              },
            ],
          },
          data: { telegramIdLastCheckedAt: now },
        });
        if (claim.count === 1) claimed.push(post);
      }
      posts = claimed;
    }
    const result = {
      checked: 0,
      verified: 0,
      corrected: 0,
      manualMismatch: 0,
      missing: 0,
      skipped: 0,
    };
    let missedNativeSchedule = false;
    const byChannel = new Map<string, typeof posts>();
    for (const post of posts) {
      byChannel.set(post.telegramChannelId, [
        ...(byChannel.get(post.telegramChannelId) ?? []),
        post,
      ]);
    }
    for (const [channelId, channelPosts] of byChannel) {
      const { loadSenderQueue } = params;
      const senderQueues =
        loadSenderQueue && !params.explicit
          ? await loadOverdueSenderQueues(channelPosts, now, (sourceId) =>
              loadSenderQueue(channelPosts[0].telegramChannel, sourceId),
            )
          : undefined;
      let remote: IdentityHistory;
      try {
        remote = await params.loadRemote(channelId, channelPosts);
      } catch (error) {
        if (params.explicit) throw error;
        result.skipped += channelPosts.length;
        continue;
      }
      const peers = await loadChannelPeers(
        this.prisma,
        channelId,
        remote.recentPublished,
      );
      // Read at most once per channel and pass, only for a post about to be
      // settled, and therefore always after the sender queues.
      let publishedSince: ReturnType<typeof readPublishedSince> | undefined;
      const readPublishedSince = async () => {
        const messages = await params.loadPublishedSince?.(
          channelPosts[0].telegramChannel,
          new Date(
            Math.min(...channelPosts.map((post) => post.createdAt.getTime())),
          ),
        );
        return (
          messages && {
            messages,
            owners: await loadChannelPeers(this.prisma!, channelId, messages),
          }
        );
      };
      const unownedSince = async (postId: string) => {
        const history = await (publishedSince ??= readPublishedSince().catch(
          () => null,
        ));
        if (!history) return null;
        const owned = claimedMessageIds(history.owners, postId);
        return history.messages.filter(({ id }) => !owned.has(id));
      };
      for (const post of channelPosts) {
        result.checked += 1;
        // GramJS currently exposes Bot API rich messages without their rich
        // text blocks. Verify those messages by the exact journaled ID returned
        // by sendRichMessage instead of incorrectly marking them as missing.
        const richMessages =
          post.publishMode === 'RICH_MESSAGE' &&
          post.telegramMessageIds.length > 0
            ? post.telegramMessageIds.map((messageId) =>
                remote.published.find((message) => message.id === messageId),
              )
            : [];
        const richMatch =
          richMessages.length > 0 && richMessages.every(Boolean)
            ? {
                messageIds: [...post.telegramMessageIds],
                matchedMessage: richMessages[0]!,
              }
            : null;
        const photoId = post.telegramMessageIds[0];
        const receipt = post.sendOperations?.[0];
        const acknowledgedPhoto =
          post.status === TelegramManagedPostStatus.PUBLISHED &&
          post.sourceType === TelegramSourceType.BOT &&
          post.telegramLinkSource === TelegramManagedPostLinkSource.AUTO &&
          post.publishMode === 'MEDIA_WITH_CAPTION' &&
          /!\[(?:📢|📣)\]\(tg:\/\/emoji\?id=\d+\)/.test(post.text ?? '') &&
          post.telegramMessageIds.length === 1 &&
          receipt?.sourceId === post.sourceId &&
          receipt?.messageIds.length === 1 &&
          receipt.messageIds[0] === photoId &&
          normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls)[0]
            ?.kind === 'PHOTO';
        const exactPhoto = acknowledgedPhoto
          ? remote.published.find(
              (message) => message.id === photoId && message.hasMedia,
            )
          : undefined;
        const exactMatch =
          richMatch ??
          (exactPhoto
            ? { messageIds: [photoId], matchedMessage: exactPhoto }
            : null);
        const scheduledAt = post.scheduledAt ?? post.publishedAt;
        const candidates =
          exactMatch || acknowledgedPhoto
            ? []
            : publishedIdentityMatches(
                {
                  text: post.text,
                  imageCount: normalizeTelegramPostMediaItems(
                    post.mediaItems,
                    post.imageUrls,
                  ).length,
                  publishMode: post.publishMode,
                  scheduledAt,
                  origin: post.origin,
                },
                remote.recentPublished,
              );
        const match =
          exactMatch ??
          unclaimedMatch(
            peers,
            post,
            selectPublishedIdentityMatch(
              candidates,
              scheduledAt,
              true,
              claimedMessageIds(peers, post.id),
            ),
            (text) => this.identity.normalizedPlainText(text),
          );
        if (
          match &&
          post.telegramLinkSource !== TelegramManagedPostLinkSource.MANUAL
        ) {
          // Later posts of this pass must see the message as taken.
          peers.set(post.id, {
            id: post.id,
            text: post.text,
            status: post.status,
            scheduledAt: post.scheduledAt,
            telegramMessageIds: match.messageIds,
          });
        }
        const currentIdsMatch =
          Boolean(match) &&
          match!.messageIds.length === post.telegramMessageIds.length &&
          match!.messageIds.every(
            (id, index) => id === post.telegramMessageIds[index],
          );
        const checkedAt = new Date();
        if (
          params.preserveUnresolved &&
          (!match ||
            (post.telegramLinkSource === TelegramManagedPostLinkSource.MANUAL &&
              !currentIdsMatch))
        ) {
          result.skipped += 1;
          continue;
        }
        if (post.telegramLinkSource === TelegramManagedPostLinkSource.MANUAL) {
          const verification = currentIdsMatch
            ? TelegramManagedPostIdVerificationStatus.VERIFIED
            : match
              ? TelegramManagedPostIdVerificationStatus.MISMATCH
              : TelegramManagedPostIdVerificationStatus.MISSING;
          const updated = await this.identity.updateIdentityIfUnchanged(post, {
            telegramIdVerificationStatus: verification,
            telegramIdVerifiedAt: currentIdsMatch ? checkedAt : null,
            telegramIdLastCheckedAt: checkedAt,
          });
          if (!updated) {
            result.skipped += 1;
            continue;
          }
          if (verification === 'VERIFIED') result.verified += 1;
          else if (verification === 'MISMATCH') result.manualMismatch += 1;
          else result.missing += 1;
          continue;
        }
        if (!match) {
          if (
            // Keep the import if Telegram history has a possible publication,
            // even when a claim or rival prevents attaching its message.
            params.explicit &&
            candidates.length === 0 &&
            post.origin === TelegramManagedPostOrigin.TELEGRAM &&
            post.remoteImportKey &&
            post.status === TelegramManagedPostStatus.SCHEDULED &&
            post.telegramIdVerificationStatus ===
              TelegramManagedPostIdVerificationStatus.MISSING
          ) {
            const removed = await removeConfirmedMissingTelegramImport(
              this.prisma,
              {
                ...post,
                workspaceId: params.workspaceId,
                remoteImportKey: post.remoteImportKey,
              },
            );
            if (removed) result.missing += 1;
            else result.skipped += 1;
            continue;
          }
          const graceExpired =
            params.explicit ||
            Boolean(
              post.scheduledAt &&
              checkedAt.getTime() - post.scheduledAt.getTime() >=
                NATIVE_SCHEDULE_MISSING_GRACE_MS,
            );
          if (
            !params.explicit &&
            graceExpired &&
            candidates.length === 0 &&
            (await markMissedNativeSchedule(
              this.prisma,
              post,
              remote,
              checkedAt,
              {
                senderQueues,
                loadPublishedSince: () => unownedSince(post.id),
              },
            ))
          ) {
            missedNativeSchedule = true;
            result.missing += 1;
            continue;
          }
          const updated = await this.identity.updateIdentityIfUnchanged(post, {
            telegramIdLastCheckedAt: checkedAt,
            ...(graceExpired
              ? {
                  telegramIdVerificationStatus:
                    TelegramManagedPostIdVerificationStatus.MISSING,
                }
              : {}),
          });
          if (!updated) {
            result.skipped += 1;
            continue;
          }
          if (graceExpired) result.missing += 1;
          else result.skipped += 1;
          continue;
        }
        const urls = match.messageIds.flatMap((messageId) => {
          const url = buildStableTelegramPostUrl({
            telegramChatId: post.telegramChannel.telegramChatId,
            messageId,
          });
          return url ? [url] : [];
        });
        const primaryId = this.identity.primaryMessageId(
          match.messageIds,
          normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls)
            .length,
        );
        const primaryUrl = primaryId
          ? buildStableTelegramPostUrl({
              telegramChatId: post.telegramChannel.telegramChatId,
              messageId: primaryId,
            })
          : null;
        const orderedUrls = primaryUrl
          ? [primaryUrl, ...urls.filter((url) => url !== primaryUrl)]
          : urls;
        const corrected =
          post.telegramMessageIds.join(',') !== match.messageIds.join(',');
        const publishedAt = match.matchedMessage.date
          ? new Date(match.matchedMessage.date)
          : (post.scheduledAt ?? checkedAt);
        const confirm = (deleteAfterHours: number | null) =>
          this.identity.updateIdentityIfUnchanged(
            { ...post, deleteAfterHours },
            {
              status: TelegramManagedPostStatus.PUBLISHED,
              telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
              telegramScheduledMessageIds: [],
              telegramMessageIds: match.messageIds,
              telegramMessageUrls: orderedUrls,
              scheduledAt: null,
              publishedAt,
              deleteAt: deleteAfterHours
                ? new Date(publishedAt.getTime() + deleteAfterHours * 3_600_000)
                : null,
              telegramIdVerificationStatus:
                TelegramManagedPostIdVerificationStatus.VERIFIED,
              telegramIdVerifiedAt: checkedAt,
              telegramIdLastCheckedAt: checkedAt,
              lastTelegramSyncedAt: checkedAt,
              lastTelegramSyncNote:
                'Published Telegram identity verified remotely.',
              lastError: null,
            },
          );
        let identityUpdated = await confirm(post.deleteAfterHours);
        if (!identityUpdated) {
          // The format of the ad may have moved the removal time meanwhile:
          // the publication is confirmed now, with the new time.
          const now = await this.prisma.telegramManagedPost.findUnique?.({
            where: { id: post.id },
            select: { deleteAfterHours: true },
          });
          if (now && now.deleteAfterHours !== post.deleteAfterHours)
            identityUpdated = await confirm(now.deleteAfterHours);
        }
        if (!identityUpdated) {
          result.skipped += 1;
          continue;
        }
        try {
          await params.repairDependants(
            params.workspaceId,
            post.telegramChannelId,
            post.id,
            publishedAt,
          );
          result.verified += 1;
          if (corrected) result.corrected += 1;
        } catch {
          const retryData = {
            telegramIdVerificationStatus:
              TelegramManagedPostIdVerificationStatus.UNVERIFIED,
            telegramIdVerifiedAt: null,
            telegramIdLastCheckedAt: checkedAt,
            lastTelegramSyncNote: this.identity.dependentRepairPendingNote,
          };
          const delegate = this.prisma.telegramManagedPost as unknown as {
            updateMany?: (args: Record<string, unknown>) => Promise<unknown>;
            update: (args: Record<string, unknown>) => Promise<unknown>;
          };
          if (delegate.updateMany) {
            await delegate.updateMany({
              where: {
                id: post.id,
                telegramLinkSource: TelegramManagedPostLinkSource.AUTO,
                telegramMessageIds: { equals: match.messageIds },
              },
              data: retryData,
            });
          } else {
            await delegate.update({
              where: { id: post.id },
              data: retryData,
            });
          }
          result.skipped += 1;
        }
      }
    }
    if (missedNativeSchedule) {
      notifyScheduledTaskDueWorkChanged('telegram.managed_posts.overdue_alert');
    }
    return result;
  }
}
