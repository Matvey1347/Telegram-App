import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type Prisma,
  TelegramManagedPostOrigin,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
  TelegramSourceType,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { selectTelegramDeletionSource } from '@api/telegram/shared/core/telegram-deletion-policy';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import {
  ManagedPostDeletionSource,
  TelegramManagedPostRemoteDeleteExecutor,
} from './telegram-managed-post-remote-delete-executor.service';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { nativeScheduleContentMatches } from './telegram-managed-post-rescheduler-repair';

const CHANNEL_DELETE_CONCURRENCY = 5;
import {
  FOLDER_NATIVE_CANCEL_PREFIX,
  matchesNativeCancellationPublicationProof,
  assertNativeCancellationPublicationStillVerified,
  nativeCancellationEvidenceSelect,
} from './telegram-managed-post-native-cancellation-proof';
import { managedPostScheduleContentHash } from './telegram-managed-post-schedule-admission';
import { findActivePlacementDraftSchedulePosts } from './telegram-managed-post-ownership';
import { projectExactManagedDeletionEvidence } from './telegram-managed-post-deletion-evidence';
type BeforeRemoteMutation = (
  tx?: Prisma.TransactionClient,
  managedPostIds?: string[],
) => Promise<void>;

type ManagedPostDeletionCandidate = {
  id: string;
  workspaceId: string;
  nativeCancellationEvidence: Prisma.TelegramManagedPostNativeCancellationEvidenceGetPayload<{
    select: typeof nativeCancellationEvidenceSelect;
  }> | null;
  mutualPromotionDelivery: { folderPost: { scheduledAt: Date } } | null;
  buttonRows: Prisma.JsonValue;
  origin: TelegramManagedPostOrigin;
  text: string | null;
  imageUrls: string[];
  mediaItems: Prisma.JsonValue;
  scheduledAt: Date | null;
  publishedAt: Date | null;
  scheduleMode: string | null;
  publishMode: string | null;
  telegramScheduledMessageIds: string[];
  telegramMessageIds: string[];
  sourceId: string | null;
  status: TelegramManagedPostStatus;
  telegramRemoteStatus: TelegramManagedPostRemoteStatus;
  telegramIdVerificationStatus: string;
  deliveryClaimOwner: string | null;
  nativeTelegramChatId: string | null;
  nativeTelegramUserId: string | null;
  sourceType: TelegramSourceType | null;
  telegramChannelId: string;
  telegramChannel: {
    username: string | null;
    telegramChatId: string | null;
    inviteLink: string | null;
    telegramAccessHash: string | null;
  };
};

export type ManagedPostRemoteDeletionResult = {
  considered: number;
  deleted: number;
  skipped: number;
  failed: number;
  results: Array<{
    postId: string;
    success: boolean;
    error?: string;
    verificationRequired?: boolean;
  }>;
};

/**
 * Deletes Telegram copies while retaining the managed-post business record.
 * Calls are grouped by channel/source so albums and split messages are removed
 * with bounded Telegram requests instead of one remote request per row.
 */
@Injectable()
export class TelegramManagedPostRemoteDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sourceAccess: TelegramSourceAccessService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
    private readonly identity: TelegramManagedPostIdentityService,
    private readonly executor: TelegramManagedPostRemoteDeleteExecutor,
  ) {}

  async deletePublishedManagedPosts(input: {
    workspaceId: string;
    managedPostIds: string[];
    exactNativeSchedules?: boolean;
    beforeRemoteMutation?: BeforeRemoteMutation;
  }): Promise<ManagedPostRemoteDeletionResult> {
    const ids = [...new Set(input.managedPostIds.filter(Boolean))];
    const pending = await findActivePlacementDraftSchedulePosts(this.prisma, {
      workspaceId: input.workspaceId,
      postIds: ids,
    });
    const eligible = ids.filter((id) => !pending.has(id));
    const posts = await this.prisma.telegramManagedPost.findMany({
      where: { id: { in: eligible }, workspaceId: input.workspaceId },
      select: {
        id: true,
        workspaceId: true,
        nativeCancellationEvidence: {
          select: nativeCancellationEvidenceSelect,
        },
        mutualPromotionDelivery: {
          select: { folderPost: { select: { scheduledAt: true } } },
        },
        buttonRows: true,
        origin: true,
        text: true,
        imageUrls: true,
        mediaItems: true,
        scheduledAt: true,
        publishedAt: true,
        scheduleMode: true,
        publishMode: true,
        status: true,
        telegramRemoteStatus: true,
        telegramIdVerificationStatus: true,
        telegramScheduledMessageIds: true,
        telegramMessageIds: true,
        sourceId: true,
        deliveryClaimOwner: true,
        nativeTelegramChatId: true,
        nativeTelegramUserId: true,
        sourceType: true,
        telegramChannelId: true,
        telegramChannel: {
          select: {
            username: true,
            telegramChatId: true,
            inviteLink: true,
            telegramAccessHash: true,
          },
        },
      },
    });
    const found = new Map(posts.map((post) => [post.id, post]));
    const results: ManagedPostRemoteDeletionResult['results'] = ids
      .filter((id) => !found.has(id))
      .map((postId) => ({
        postId,
        success: false,
        ...(pending.has(postId)
          ? {
              error:
                'The placement schedule needs reconciliation before deletion.',
              verificationRequired: true,
            }
          : { error: 'Managed post not found in workspace' }),
      }));
    const deletedPostIds: string[] = [];
    const nativeScheduleIds = new Set<string>();
    const nativeSchedules = posts.filter(
      (post) =>
        post.scheduleMode === 'TELEGRAM_NATIVE' &&
        post.telegramMessageIds.length === 0 &&
        post.telegramScheduledMessageIds.length > 0 &&
        post.telegramRemoteStatus !==
          TelegramManagedPostRemoteStatus.AUTO_DELETED,
    );
    const nativeByChannel = groupBy(nativeSchedules, (post) =>
      input.exactNativeSchedules
        ? JSON.stringify([
            post.telegramChannelId,
            post.sourceId,
            post.nativeTelegramChatId,
            post.nativeTelegramUserId,
          ])
        : post.telegramChannelId,
    );
    const nativeChannelGroups = [...nativeByChannel.entries()];
    for (
      let index = 0;
      index < nativeChannelGroups.length;
      index += CHANNEL_DELETE_CONCURRENCY
    ) {
      const outcomes = await Promise.all(
        nativeChannelGroups
          .slice(index, index + CHANNEL_DELETE_CONCURRENCY)
          .map(([, channelPosts]) =>
            input.exactNativeSchedules
              ? this.deleteExactNativeSchedules(
                  input.workspaceId,
                  channelPosts,
                  input.beforeRemoteMutation,
                )
              : this.resolveNativeScheduledPosts(
                  input.workspaceId,
                  channelPosts[0].telegramChannelId,
                  channelPosts,
                ),
          ),
      );
      for (const resolved of outcomes) {
        deletedPostIds.push(...resolved.deletedPostIds);
        resolved.results.forEach((result) =>
          nativeScheduleIds.add(result.postId),
        );
        results.push(...resolved.results);
      }
    }
    const alreadyDeleted = posts.filter(
      (post) =>
        post.telegramRemoteStatus ===
        TelegramManagedPostRemoteStatus.AUTO_DELETED,
    );
    results.push(
      ...alreadyDeleted.map((post) => ({ postId: post.id, success: true })),
    );
    const publishedCandidates = posts.filter(
      (post) =>
        post.telegramRemoteStatus !==
          TelegramManagedPostRemoteStatus.AUTO_DELETED &&
        !nativeScheduleIds.has(post.id) &&
        post.telegramMessageIds.length > 0,
    );
    const candidates = publishedCandidates.filter((post) => {
      if (
        !input.exactNativeSchedules ||
        !post.deliveryClaimOwner?.startsWith(FOLDER_NATIVE_CANCEL_PREFIX)
      )
        return true;
      const verified =
        post.status === 'PUBLISHED' &&
        post.telegramRemoteStatus === 'PUBLISHED' &&
        post.telegramIdVerificationStatus === 'VERIFIED' &&
        !post.telegramScheduledMessageIds.length &&
        post.nativeTelegramChatId &&
        post.telegramChannel.telegramChatId === post.nativeTelegramChatId &&
        matchesNativeCancellationPublicationProof(post) &&
        post.nativeCancellationEvidence?.payloadHash ===
          managedPostScheduleContentHash(post);
      if (!verified)
        results.push({
          postId: post.id,
          success: false,
          verificationRequired: true,
          error:
            'Published identity of the uncertain cancellation is not verified',
        });
      return Boolean(verified);
    });
    const withoutRemoteIds = posts.filter(
      (post) =>
        post.telegramRemoteStatus !==
          TelegramManagedPostRemoteStatus.AUTO_DELETED &&
        !nativeScheduleIds.has(post.id) &&
        post.telegramMessageIds.length === 0,
    );
    results.push(
      ...withoutRemoteIds.map((post) => ({
        postId: post.id,
        success: false,
        error: 'Managed post has no published Telegram message IDs',
      })),
    );

    const byChannel = groupBy(candidates, (post) => post.telegramChannelId);
    const channelGroups = [...byChannel.entries()];
    for (
      let index = 0;
      index < channelGroups.length;
      index += CHANNEL_DELETE_CONCURRENCY
    ) {
      const outcomes = await Promise.all(
        channelGroups
          .slice(index, index + CHANNEL_DELETE_CONCURRENCY)
          .map(([channelId, channelPosts]) =>
            this.deleteChannelPosts(
              input.workspaceId,
              channelId,
              channelPosts,
              input.beforeRemoteMutation,
            ),
          ),
      );
      for (const outcome of outcomes) {
        deletedPostIds.push(...outcome.deletedPostIds);
        results.push(...outcome.results);
      }
    }
    if (deletedPostIds.length) {
      const data = {
        status: TelegramManagedPostStatus.PUBLISHED,
        telegramRemoteStatus: TelegramManagedPostRemoteStatus.AUTO_DELETED,
        lastTelegramSyncedAt: new Date(),
        lastTelegramSyncNote:
          'Published Telegram messages were automatically deleted; the managed post record was retained.',
        lastError: null,
      };
      if (input.beforeRemoteMutation || input.exactNativeSchedules) {
        const confirmed = await projectExactManagedDeletionEvidence(
          this.prisma,
          input.workspaceId,
          deletedPostIds.flatMap((id) => {
            const post = found.get(id);
            return post ? [post] : [];
          }),
          data,
        );
        const projectedIds = new Set(deletedPostIds);
        for (const outcome of results) {
          if (
            !projectedIds.has(outcome.postId) ||
            confirmed.has(outcome.postId)
          )
            continue;
          outcome.success = false;
          outcome.verificationRequired = true;
          outcome.error =
            'Managed post identity changed before deletion evidence was saved';
        }
      } else {
        await this.prisma.telegramManagedPost.updateMany({
          where: { id: { in: deletedPostIds }, workspaceId: input.workspaceId },
          data,
        });
      }
    }
    const failed = results.filter((result) => !result.success).length;
    const successfulIds = new Set(
      results.filter((item) => item.success).map((item) => item.postId),
    );
    return {
      considered: ids.length,
      deleted: deletedPostIds.filter((id) => successfulIds.has(id)).length,
      skipped: alreadyDeleted.length,
      failed,
      results,
    };
  }

  private async deleteExactNativeSchedules(
    workspaceId: string,
    posts: ManagedPostDeletionCandidate[],
    beforeRemoteMutation?: BeforeRemoteMutation,
  ) {
    const {
      sourceId,
      sourceType,
      telegramChannelId,
      telegramChannel,
      nativeTelegramChatId,
      nativeTelegramUserId,
    } = posts[0];
    const results: ManagedPostRemoteDeletionResult['results'] = [];
    const deletedPostIds: string[] = [];
    const failure = (postId: string) => ({
      postId,
      success: false,
      verificationRequired: true,
      error:
        'Telegram could not verify cancellation from the original publishing account. The promotion was kept.',
    });
    if (
      !sourceId ||
      sourceType !== TelegramSourceType.MTPROTO ||
      !nativeTelegramChatId ||
      !nativeTelegramUserId ||
      telegramChannel.telegramChatId !== nativeTelegramChatId
    ) {
      return { deletedPostIds, results: posts.map(({ id }) => failure(id)) };
    }
    try {
      const account = await this.access.connectedAccount(
        workspaceId,
        telegramChannelId,
        sourceId,
      );
      if (account.telegramUserId !== nativeTelegramUserId)
        return { deletedPostIds, results: posts.map(({ id }) => failure(id)) };
      const credentials = this.access.accountCredentials(account);
      const channel = this.access.mtprotoChannelReference(telegramChannel);
      const ids = posts.flatMap((post) => post.telegramScheduledMessageIds);
      const overlapping = await this.prisma.telegramManagedPost.findFirst({
        where: {
          workspaceId,
          telegramChannelId,
          id: { notIn: posts.map(({ id }) => id) },
          telegramScheduledMessageIds: { hasSome: ids },
        },
        select: { id: true },
      });
      if (overlapping || new Set(ids).size !== ids.length) {
        return { deletedPostIds, results: posts.map(({ id }) => failure(id)) };
      }
      const pending = await this.mtproto.getScheduledMessagesByIds({
        ...credentials,
        channel,
        messageIds: ids,
        requireCompleteResponse: true,
        expectedTelegramUserId: nativeTelegramUserId,
      });
      for (const post of posts) {
        const scheduledAt = post.scheduledAt;
        const cutoff =
          scheduledAt &&
          new Date(Math.floor(scheduledAt.getTime() / 1000) * 1000);
        if (!scheduledAt || !cutoff || cutoff.getTime() <= Date.now()) {
          results.push(failure(post.id));
          continue;
        }
        const matched = pending.filter(({ id }) =>
          post.telegramScheduledMessageIds.includes(id),
        );
        const scheduledSecond = Math.floor(scheduledAt.getTime() / 1000);
        if (
          matched.length &&
          (!nativeScheduleContentMatches(post, matched) ||
            matched.some(
              ({ date }) =>
                !date ||
                Math.floor(Date.parse(date) / 1000) !== scheduledSecond,
            ))
        ) {
          results.push(failure(post.id));
          continue;
        }
        const messageIds = matched.map(({ id }) => id);
        if (messageIds.length) {
          if (beforeRemoteMutation) {
            // A cancellation started under an old work lease is not licensed
            // to repeat merely because the lease expired. Its successor may
            // read the original queue, but only absence before the deadline
            // or acknowledgement can settle this durable claim.
            const claimed = await this.prisma.$transaction(async (tx) => {
              await beforeRemoteMutation(tx, [post.id]);
              const [clock] = await tx.$queryRaw<
                { now: Date }[]
              >`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`;
              if (!clock || cutoff <= clock.now) return false;
              const { count } = await tx.telegramManagedPost.updateMany({
                where: {
                  id: post.id,
                  workspaceId,
                  telegramChannelId,
                  status: 'SCHEDULED',
                  scheduledAt,
                  sourceId,
                  sourceType,
                  nativeTelegramChatId,
                  nativeTelegramUserId,
                  telegramScheduledMessageIds: {
                    equals: post.telegramScheduledMessageIds,
                  },
                  telegramMessageIds: { isEmpty: true },
                  deliveryClaimOwner: null,
                  scheduleAdmission: { is: null },
                },
                data: {
                  deliveryClaimOwner: `${FOLDER_NATIVE_CANCEL_PREFIX}${randomUUID()}`,
                },
              });
              return count === 1;
            });
            if (!claimed) {
              results.push(failure(post.id));
              continue;
            }
          }
          try {
            await this.mtproto.deleteScheduledPost({
              ...credentials,
              channel,
              messageIds,
              scheduleAt: cutoff,
              expectedTelegramUserId: nativeTelegramUserId,
            });
          } catch {
            const remaining = await this.mtproto.getScheduledMessagesByIds({
              ...credentials,
              channel,
              messageIds,
              requireCompleteResponse: true,
              expectedTelegramUserId: nativeTelegramUserId,
            });
            if (remaining.length || cutoff.getTime() <= Date.now()) {
              results.push(failure(post.id));
              continue;
            }
          }
        }
        if (!messageIds.length && cutoff.getTime() <= Date.now()) {
          results.push(failure(post.id));
          continue;
        }
        deletedPostIds.push(post.id);
        results.push({ postId: post.id, success: true });
      }
    } catch {
      const accounted = new Set(results.map(({ postId }) => postId));
      results.push(
        ...posts
          .filter(({ id }) => !accounted.has(id))
          .map(({ id }) => failure(id)),
      );
    }
    return { deletedPostIds, results };
  }

  private async resolveNativeScheduledPosts(
    workspaceId: string,
    channelId: string,
    posts: ManagedPostDeletionCandidate[],
  ) {
    const sources = await this.sourceAccess.sourcesForChannel(
      workspaceId,
      channelId,
    );
    const source =
      sources.find(
        (candidate) =>
          candidate.sourceType === TelegramSourceType.MTPROTO &&
          candidate.sourceId === posts[0].sourceId &&
          candidate.permissions.canDeleteMessages,
      ) ??
      sources.find(
        (candidate) =>
          candidate.sourceType === TelegramSourceType.MTPROTO &&
          candidate.permissions.canDeleteMessages,
      );
    if (!source) {
      return {
        deletedPostIds: [],
        results: posts.map((post) => ({
          postId: post.id,
          success: false,
          error:
            'No connected Telegram user account can reconcile and delete the native scheduled post',
        })),
      };
    }
    try {
      const account = await this.access.connectedAccount(
        workspaceId,
        channelId,
        source.sourceId,
      );
      const channel = posts[0].telegramChannel;
      const scheduledMessageIds = [
        ...new Set(posts.flatMap((post) => post.telegramScheduledMessageIds)),
      ];
      const remote = await this.mtproto.getManagedPostMessages({
        ...this.access.accountCredentials(account),
        channel: this.access.mtprotoChannelReference(channel),
        publishedMessageIds: scheduledMessageIds,
        scheduledMessageIds,
      });
      const remoteScheduledIds = new Set(
        remote.scheduled.map((message) => message.id),
      );
      const deletedPostIds: string[] = [];
      const results: ManagedPostRemoteDeletionResult['results'] = [];
      for (const post of posts) {
        const stillScheduled = post.telegramScheduledMessageIds.some((id) =>
          remoteScheduledIds.has(id),
        );
        if (stillScheduled) {
          await this.mtproto.deleteScheduledPost({
            ...this.access.accountCredentials(account),
            channel: this.access.mtprotoChannelReference(channel),
            messageIds: post.telegramScheduledMessageIds,
          });
          deletedPostIds.push(post.id);
          results.push({ postId: post.id, success: true });
          continue;
        }
        const directPublished = remote.published.filter((message) =>
          post.telegramScheduledMessageIds.includes(message.id),
        );
        const identityMatch = directPublished.length
          ? { messageIds: directPublished.map((message) => message.id) }
          : this.identity.findPublishedIdentity(
              {
                text: post.text,
                imageCount: normalizeTelegramPostMediaItems(
                  post.mediaItems,
                  post.imageUrls,
                ).length,
                publishMode: post.publishMode,
                scheduledAt: post.scheduledAt,
                origin: post.origin,
              },
              remote.recentPublished,
            );
        if (!identityMatch) {
          results.push({
            postId: post.id,
            success: false,
            error:
              'The native scheduled post is no longer pending and its published Telegram message could not be identified',
          });
          continue;
        }
        post.telegramMessageIds = identityMatch.messageIds;
        await this.prisma.telegramManagedPost.update({
          where: { id: post.id },
          data: {
            status: TelegramManagedPostStatus.PUBLISHED,
            telegramRemoteStatus: TelegramManagedPostRemoteStatus.PUBLISHED,
            telegramScheduledMessageIds: [],
            telegramMessageIds: identityMatch.messageIds,
            publishedAt: post.scheduledAt,
            lastTelegramSyncedAt: new Date(),
            lastTelegramSyncNote:
              'Native scheduled Telegram post was reconciled before automatic folder cleanup.',
          },
        });
      }
      return { deletedPostIds, results };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        deletedPostIds: [],
        results: posts.map((post) => ({
          postId: post.id,
          success: false,
          error: message,
        })),
      };
    }
  }

  private async deleteChannelPosts(
    workspaceId: string,
    channelId: string,
    channelPosts: ManagedPostDeletionCandidate[],
    beforeRemoteMutation?: BeforeRemoteMutation,
  ) {
    const verificationFailures: ManagedPostRemoteDeletionResult['results'] = [];
    const cancellationPosts = channelPosts.filter((post) =>
      post.deliveryClaimOwner?.startsWith(FOLDER_NATIVE_CANCEL_PREFIX),
    );
    if (cancellationPosts.length) {
      const ids = cancellationPosts.flatMap((post) => post.telegramMessageIds);
      const overlap = await this.prisma.telegramManagedPost.findFirst({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          id: { notIn: cancellationPosts.map((post) => post.id) },
          telegramMessageIds: { hasSome: ids },
        },
        select: { id: true },
      });
      if (overlap || new Set(ids).size !== ids.length) {
        verificationFailures.push(
          ...cancellationPosts.map((post) => ({
            postId: post.id,
            success: false,
            verificationRequired: true,
            error:
              'Published Telegram IDs require unique verification before cancellation cleanup',
          })),
        );
        const blocked = new Set(cancellationPosts.map((post) => post.id));
        channelPosts = channelPosts.filter((post) => !blocked.has(post.id));
        if (!channelPosts.length)
          return { deletedPostIds: [], results: verificationFailures };
      }
    }
    const sources = await this.sourceAccess
      .sourcesForChannel(workspaceId, channelId)
      .catch(() => []);
    const bySource = groupBy(channelPosts, (post) => {
      const selected = this.selectDeletionSource(sources, post);
      return selected
        ? `${selected.sourceType}:${selected.sourceId}`
        : 'unavailable';
    });
    const deletedPostIds: string[] = [];
    const results: ManagedPostRemoteDeletionResult['results'] =
      verificationFailures;
    for (const sourcePosts of bySource.values()) {
      const source = this.selectDeletionSource(sources, sourcePosts[0]);
      if (!source) {
        results.push(
          ...sourcePosts.map((post) => ({
            postId: post.id,
            success: false,
            error: 'No Telegram source with delete permission is available',
          })),
        );
        continue;
      }
      try {
        const failures = await this.executor.deleteMessages({
          workspaceId,
          channelId,
          channel: sourcePosts[0].telegramChannel,
          source,
          rawMessageIds: sourcePosts.flatMap((post) => post.telegramMessageIds),
          ...(beforeRemoteMutation && {
            beforeRemoteMutation: () =>
              beforeRemoteMutation(
                undefined,
                sourcePosts.map((post) => post.id),
              ),
          }),
          ...(sourcePosts.some((post) =>
            post.deliveryClaimOwner?.startsWith(FOLDER_NATIVE_CANCEL_PREFIX),
          ) && {
            beforeRemoteMutation: () =>
              this.prisma.$transaction(async (tx) => {
                await beforeRemoteMutation?.(
                  tx,
                  sourcePosts.map((post) => post.id),
                );
                await assertNativeCancellationPublicationStillVerified(
                  tx,
                  sourcePosts.filter((post) =>
                    post.deliveryClaimOwner?.startsWith(
                      FOLDER_NATIVE_CANCEL_PREFIX,
                    ),
                  ),
                );
              }),
          }),
        });
        for (const post of sourcePosts) {
          const error = post.telegramMessageIds
            .map(Number)
            .map((messageId) => failures.get(messageId))
            .find(Boolean);
          results.push({
            postId: post.id,
            success: !error,
            error,
            ...(error &&
              post.deliveryClaimOwner?.startsWith(
                FOLDER_NATIVE_CANCEL_PREFIX,
              ) && { verificationRequired: true }),
          });
          if (!error) deletedPostIds.push(post.id);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push(
          ...sourcePosts.map((post) => ({
            postId: post.id,
            success: false,
            ...(post.deliveryClaimOwner?.startsWith(
              FOLDER_NATIVE_CANCEL_PREFIX,
            ) && { verificationRequired: true }),
            error: message,
          })),
        );
      }
    }
    return { deletedPostIds, results };
  }

  private selectDeletionSource<T extends ManagedPostDeletionSource>(
    sources: T[],
    post: {
      sourceId: string | null;
      sourceType: TelegramSourceType | null;
      publishedAt: Date | null;
    },
  ) {
    return selectTelegramDeletionSource(sources, post);
  }
}

function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const value = key(item);
    groups.set(value, [...(groups.get(value) ?? []), item]);
  }
  return groups;
}
