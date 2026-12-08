import { Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import type { ManagedPostsSyncResult } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { parseTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { TelegramRemoteScheduledPostImportService } from './telegram-remote-scheduled-post-import.service';
import {
  telegramChannelNotFound,
  telegramPostsBadRequest,
} from './telegram-posts.errors';
import {
  ChannelReadObservation,
  type ChannelReadObservationGuard,
} from './telegram-channel-read-observation';

export type ManagedPostSyncExecution = ChannelReadObservationGuard & {
  sourceId: string;
  onChunkCommitted(
    tx: Prisma.TransactionClient,
    progress: { processedPosts: number; changedPosts: number },
  ): Promise<void>;
  onCommitted(
    tx: Prisma.TransactionClient,
    result: ManagedPostsSyncResult,
  ): Promise<void>;
};

@Injectable()
export class TelegramManagedPostRemoteLoaderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly support: TelegramChannelsSupportService,
    private readonly access: TelegramChannelAccessService,
    private readonly catalog: TelegramChannelCatalogService,
    private readonly scheduledImport: TelegramRemoteScheduledPostImportService,
  ) {}

  async load(
    userId: string,
    channelId: string,
    execution?: ManagedPostSyncExecution,
  ) {
    const workspaceId = await this.support.workspace(userId);
    const [channelView, channelRow] = await Promise.all([
      this.catalog.findOne(userId, channelId),
      this.prisma.telegramChannel.findFirst({
        where: { id: channelId, workspaceId },
        select: {
          id: true,
          workspaceId: true,
          telegramChatId: true,
          username: true,
          assignedMemberId: true,
        },
      }),
    ]);
    if (!channelRow) throw telegramChannelNotFound();
    const channel = {
      ...channelView,
      username: channelRow.username,
      telegramChatId: channelRow.telegramChatId,
    };
    const account = await this.access.connectedAccount(
      workspaceId,
      channelId,
      execution?.sourceId,
    );
    const observation = await ChannelReadObservation.begin(
      this.prisma,
      channelRow,
      account,
      execution && {
        signal: execution.signal,
        expectedChatId: execution.expectedChatId,
        beforeRemote: execution.beforeRemote,
        assertLive: execution.assertLive,
      },
      'managed-posts',
    );
    const channelReference = this.access.mtprotoChannelReference(channel);
    if (!channelReference.telegramChatId && !channelReference.username) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_TELEGRAM_REFERENCE_MISSING',
        'Channel has no Telegram reference',
      );
    }
    const scheduledSync =
      await this.scheduledImport.syncRemoteScheduledManagedPosts({
        workspaceId,
        channelId,
        channel,
        assignedMemberId: channelRow.assignedMemberId,
        account,
        observation,
        onChunkCommitted: execution?.onChunkCommitted,
      });
    const posts = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        nativeScheduleLineageRequired: false,
        telegramRemoteStatus: {
          not: TelegramManagedPostRemoteStatus.AUTO_DELETED,
        },
        OR: [
          {
            status: {
              in: [
                TelegramManagedPostStatus.SCHEDULED,
                TelegramManagedPostStatus.PUBLISHED,
                TelegramManagedPostStatus.FAILED,
              ],
            },
            telegramMessageIds: { isEmpty: false },
          },
          { telegramMessageUrls: { isEmpty: false } },
          { status: TelegramManagedPostStatus.SCHEDULED },
        ],
      },
      include: {
        group: { select: { isSystem: true, systemKey: true } },
        adSalePlacements: {
          where: {
            status: TelegramAdPlacementStatus.COMPLETED,
            publishedAt: { not: null },
            deletedAt: { not: null },
          },
          select: { publishedAt: true },
          take: 1,
        },
      },
    });
    const publishedMessageIds = [
      ...new Set([
        ...posts.flatMap((post) => post.telegramMessageIds),
        ...posts.flatMap((post) =>
          post.telegramMessageUrls.flatMap((url) => {
            const parsed = parseTelegramPostUrl(url);
            return parsed ? [parsed.messageId] : [];
          }),
        ),
      ]),
    ];
    const scheduledMessageIds = [
      ...new Set(
        posts
          .filter((post) => post.status === TelegramManagedPostStatus.SCHEDULED)
          .flatMap((post) => post.telegramScheduledMessageIds),
      ),
    ];
    await observation.beforeRemote();
    const remote = await this.mtprotoClient
      .getManagedPostMessages({
        ...observation.remoteOptions(),
        ...this.access.accountCredentials(account),
        channel: channelReference,
        publishedMessageIds,
        scheduledMessageIds,
      })
      .catch((error: unknown) => {
        observation.rethrowRateLimit(error);
        throw error;
      });
    return {
      workspaceId,
      channel,
      account,
      observation,
      posts,
      scheduledSync,
      remote,
      publishedById: new Map(
        remote.published.map((message) => [message.id, message]),
      ),
      scheduledById: new Map(
        remote.scheduled.map((message) => [message.id, message]),
      ),
    };
  }
}
