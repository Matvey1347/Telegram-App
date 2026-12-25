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

type ManagedPostDeletionCandidate = {
  id: string;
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
  sourceType: TelegramSourceType | null;
  telegramChannelId: string;
  telegramChannel: {
    username: string | null;
    telegramChatId: string | null;
    inviteLink: string | null;
    telegramAccessHash: string | null;
  };
};

/** The posts whose removal time was not moved since they were chosen. */
type StillDue = (
  posts: ManagedPostDeletionCandidate[],
) => Promise<ManagedPostDeletionCandidate[]>;

export type ManagedPostRemoteDeletionResult = {
  considered: number;
  deleted: number;
  skipped: number;
  failed: number;
  results: Array<{ postId: string; success: boolean; error?: string }>;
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
    expectedVersion?: { postId: string; updatedAt: Date };
    /**
     * Delete only posts whose own removal time is still not later than this. The
     * time can be moved after the caller chose the posts, so it is read again
     * right before Telegram is asked. A post that was moved is only skipped.
     */
    dueAt?: Date;
  }): Promise<ManagedPostRemoteDeletionResult> {
    const ids = [...new Set(input.managedPostIds.filter(Boolean))];
    const version = input.expectedVersion;
    const scope = version
      ? { AND: { id: version.postId, updatedAt: version.updatedAt } }
      : {};
    const { dueAt } = input;
    const posts = await this.prisma.telegramManagedPost.findMany({
      where: {
        id: { in: ids },
        workspaceId: input.workspaceId,
        ...scope,
        ...(dueAt ? { deleteAt: { lte: dueAt } } : {}),
      },
      select: {
        id: true,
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
        telegramScheduledMessageIds: true,
        telegramMessageIds: true,
        sourceId: true,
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
    const missing = ids.filter((id) => !found.has(id));
    const moved = new Set(dueAt ? missing : []);
    const stillDue: StillDue = async (chosen) => {
      if (!dueAt || !chosen.length) return chosen;
      const due = await this.prisma.telegramManagedPost.findMany({
        where: {
          id: { in: chosen.map((post) => post.id) },
          workspaceId: input.workspaceId,
          deleteAt: { lte: dueAt },
        },
        select: { id: true },
      });
      const dueIds = new Set(due.map((post) => post.id));
      return chosen.filter((post) => {
        if (!dueIds.has(post.id)) moved.add(post.id);
        return dueIds.has(post.id);
      });
    };
    const results: ManagedPostRemoteDeletionResult['results'] = missing
      .filter((id) => !moved.has(id))
      .map((postId) => ({
        postId,
        success: false,
        error: 'Managed post not found in workspace',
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
        ? JSON.stringify([post.telegramChannelId, post.sourceId])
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
              ? this.deleteExactNativeSchedules(input.workspaceId, channelPosts)
              : this.resolveNativeScheduledPosts(
                  input.workspaceId,
                  channelPosts[0].telegramChannelId,
                  channelPosts,
                  stillDue,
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
    const candidates = posts.filter(
      (post) =>
        post.telegramRemoteStatus !==
          TelegramManagedPostRemoteStatus.AUTO_DELETED &&
        !nativeScheduleIds.has(post.id) &&
        !moved.has(post.id) &&
        post.telegramMessageIds.length > 0,
    );
    const withoutRemoteIds = posts.filter(
      (post) =>
        post.telegramRemoteStatus !==
          TelegramManagedPostRemoteStatus.AUTO_DELETED &&
        !nativeScheduleIds.has(post.id) &&
        !moved.has(post.id) &&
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
              stillDue,
            ),
          ),
      );
      for (const outcome of outcomes) {
        deletedPostIds.push(...outcome.deletedPostIds);
        results.push(...outcome.results);
      }
    }
    if (deletedPostIds.length) {
      const { count } = await this.prisma.telegramManagedPost.updateMany({
        where: {
          id: { in: deletedPostIds },
          workspaceId: input.workspaceId,
          ...scope,
        },
        data: {
          status: TelegramManagedPostStatus.PUBLISHED,
          telegramRemoteStatus: TelegramManagedPostRemoteStatus.AUTO_DELETED,
          lastTelegramSyncedAt: new Date(),
          lastTelegramSyncNote:
            'Published Telegram messages were automatically deleted; the managed post record was retained.',
          lastError: null,
        },
      });
      if (version && count === 0) {
        const result = results.find((item) => item.postId === version.postId);
        if (result) {
          result.success = false;
          result.error =
            'Managed post changed before the Telegram deletion could be recorded';
        }
      }
    }
    const failed = results.filter((result) => !result.success).length;
    return {
      considered: ids.length,
      deleted: deletedPostIds.length,
      skipped: alreadyDeleted.length + moved.size,
      failed,
      results,
    };
  }

  private async deleteExactNativeSchedules(
    workspaceId: string,
    posts: ManagedPostDeletionCandidate[],
  ) {
    const { sourceId, sourceType, telegramChannelId, telegramChannel } =
      posts[0];
    const results: ManagedPostRemoteDeletionResult['results'] = [];
    const deletedPostIds: string[] = [];
    const failure = (postId: string) => ({
      postId,
      success: false,
      error:
        'Telegram could not verify cancellation from the original publishing account. The promotion was kept.',
    });
    if (
      !sourceId ||
      sourceType !== TelegramSourceType.MTPROTO ||
      !telegramChannel.telegramChatId
    ) {
      return { deletedPostIds, results: posts.map(({ id }) => failure(id)) };
    }
    try {
      const account = await this.access.connectedAccount(
        workspaceId,
        telegramChannelId,
        sourceId,
      );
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
      });
      for (const post of posts) {
        const scheduledAt = post.scheduledAt;
        if (!scheduledAt || scheduledAt.getTime() <= Date.now()) {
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
          try {
            await this.mtproto.deleteScheduledPost({
              ...credentials,
              channel,
              messageIds,
              scheduleAt: scheduledAt,
            });
          } catch {
            const remaining = await this.mtproto.getScheduledMessagesByIds({
              ...credentials,
              channel,
              messageIds,
              requireCompleteResponse: true,
            });
            if (remaining.length || scheduledAt.getTime() <= Date.now()) {
              results.push(failure(post.id));
              continue;
            }
          }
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
    stillDue: StillDue,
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
      for (const post of await stillDue(posts)) {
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
    stillDue: StillDue,
  ) {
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
    const results: ManagedPostRemoteDeletionResult['results'] = [];
    for (const chosenPosts of bySource.values()) {
      const source = this.selectDeletionSource(sources, chosenPosts[0]);
      const sourcePosts = await stillDue(chosenPosts);
      if (!sourcePosts.length) continue;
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
        });
        for (const post of sourcePosts) {
          const error = post.telegramMessageIds
            .map(Number)
            .map((messageId) => failures.get(messageId))
            .find(Boolean);
          results.push({ postId: post.id, success: !error, error });
          if (!error) deletedPostIds.push(post.id);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push(
          ...sourcePosts.map((post) => ({
            postId: post.id,
            success: false,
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
