import type { TelegramMtprotoChannelResolution } from './telegram-mtproto-channel-resolution';
import { hasTelegramMessageMedia } from './telegram-message-media';
import {
  readTelegramHistoryFromCutoff,
  type TelegramHistoryCutoff,
} from './telegram-history-cutoff';
import { inviteReadStop, inviteReadStopWarning } from './telegram-invite-read-stop';
import {
  waitTelegramOperationWithTimeout,
  withTelegramReadDeadline,
} from './telegram-publication-deadline';
import {
  SHARED_INVITE_READ_WAIT_MS,
  withSharedTelegramReadDeadline,
} from './telegram-shared-read-deadline';
import { BadRequestException } from '@nestjs/common';
import { Api, TelegramClient } from 'telegram';
import { HTMLParser } from 'telegram/extensions/html';
import {
  type StoredTelegramChannelReference,
  type InviteLinksProgressCallback,
  type InviteLinkLoadedCallback,
} from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

type Dependencies = {
  asImportableTelegramEntity: TelegramMtprotoChannelResolution['asImportableTelegramEntity'];
  closeClient: TelegramMtprotoClient['closeClient'];
  createClient: TelegramMtprotoClient['createClient'];
  getAllChannelInviteLinksInternal: TelegramMtprotoClient['getAllChannelInviteLinksInternal'];
  getTelegramErrorCode: TelegramMtprotoClient['getTelegramErrorCode'];
  logger: TelegramMtprotoClient['logger'];
  resolveStoredChannel: TelegramMtprotoClient['resolveStoredChannel'];
  telegramMetadataTimeoutMs: TelegramMtprotoClient['telegramMetadataTimeoutMs'];
  telegramResolveTimeoutMs: TelegramMtprotoClient['telegramResolveTimeoutMs'];
  toFiniteNumber: TelegramMtprotoClient['toFiniteNumber'];
  toTelegramDate: TelegramMtprotoClient['toTelegramDate'];
  withTimeout: TelegramMtprotoClient['withTimeout'];
};

export class TelegramMtprotoChannelHistory {
  constructor(private readonly context: Dependencies) {}

  private readonly maxPostBackfillLimit = 10_000;

  private readonly postCutoffPageSize = 100;

  async getChannelHistorical(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    postLimit?: number;
    postsFrom?: Date | null;
    syncPosts?: boolean;
    syncInviteLinks?: boolean;
    inviteLinksCreatedFrom?: Date | null;
    onInviteLinksProgress?: InviteLinksProgressCallback;
    onInviteLinkLoaded?: InviteLinkLoadedCallback;
  }) {
    const collected: Parameters<InviteLinkLoadedCallback>[0][] = [];
    const read = {
      key: params.session,
      timeoutMs: 60_000,
      label: 'Telegram channel history sync',
      create: (signal?: AbortSignal) =>
        this.context.createClient(
          params,
          params.syncInviteLinks ? undefined : signal,
        ),
      close: (client: TelegramClient) => this.context.closeClient(client),
      run: async (
        client: TelegramClient,
        ensureActive: () => void = () => undefined,
      ) => {
        const resolved = params.channel
          ? await this.context.resolveStoredChannel(client, params.channel)
          : null;
        const entity = resolved
          ? resolved.entity
          : await this.context.withTimeout(
              client.getEntity(params.channelRef as string),
              this.context.telegramResolveTimeoutMs,
              'Telegram history channel lookup',
            );
        const posts =
          params.syncPosts === false
            ? []
            : params.postsFrom
              ? await this.getChannelMessagesFromCutoff(client, entity, {
                  postLimit: params.postLimit,
                  postsFrom: params.postsFrom,
                })
              : await this.context.withTimeout(
                  client.getMessages(entity, {
                    limit: Math.max(
                      1,
                      Math.min(
                        this.maxPostBackfillLimit,
                        params.postLimit || 100,
                      ),
                    ),
                  }),
                  this.context.telegramMetadataTimeoutMs,
                  'Telegram channel history lookup',
                );
        const dailyMap = new Map<
          string,
          {
            date: string;
            viewsCount: number;
            reactionsCount: number;
            forwardsCount: number;
          }
        >();
        for (const post of posts) {
          if (!post?.date) continue;
          const day = new Date(post.date);
          const date = new Date(
            day.getFullYear(),
            day.getMonth(),
            day.getDate(),
          )
            .toISOString()
            .slice(0, 10);
          const existing = dailyMap.get(date) || {
            date,
            viewsCount: 0,
            reactionsCount: 0,
            forwardsCount: 0,
          };
          const reactionsCount = Array.isArray(post.reactions?.results)
            ? post.reactions.results.reduce(
                (sum: number, row: any) => sum + Number(row?.count || 0),
                0,
              )
            : 0;
          existing.viewsCount += Number(post.views || 0);
          existing.forwardsCount += Number(post.forwards || 0);
          existing.reactionsCount += reactionsCount;
          dailyMap.set(date, existing);
        }

        let inviteFailure: string | undefined;
        const inviteLinksResult =
          params.syncInviteLinks === false
            ? null
            : await this.context
                .getAllChannelInviteLinksInternal(
                  client,
                  this.context.asImportableTelegramEntity(entity, 'channel'),
                  params.onInviteLinksProgress,
                  async (link, loadedCount, expectedTotal, warnings) => {
                    ensureActive();
                    await params.onInviteLinkLoaded?.(
                      link,
                      loadedCount,
                      expectedTotal,
                      warnings,
                    );
                    ensureActive();
                    collected.push(link);
                  },
                  params.inviteLinksCreatedFrom ?? null,
                  resolved?.channel.isCreator,
                )
                .catch((error: unknown) => {
                  // Standalone invite stages must fail. A combined read can still save posts.
                  if (params.syncPosts === false) throw error;
                  const stopped = inviteReadStop(error);
                  inviteFailure = stopped
                    ? inviteReadStopWarning(stopped)
                    : this.context
                      .getTelegramErrorCode(error)
                      .match(/^[A-Z][A-Z0-9_]{1,79}$/u)?.[0] ?? 'UNAVAILABLE';
                  return null;
                });
        const inviteLinks = (inviteLinksResult?.links ?? []).map((inv) => ({
          url: inv.url,
          name: inv.title,
          joinedCount: inv.usage,
          isRevoked: inv.revoked,
        }));

        return {
          channel: resolved?.channel,
          inviteLinks,
          inviteLinksDetailed: inviteLinksResult?.links,
          inviteLinksUnavailable: !!inviteFailure,
          inviteLinkWarnings: inviteFailure
            ? [inviteFailure]
            : inviteLinksResult?.warnings,
          inviteLinksScope: inviteLinksResult?.scope,
          inviteLinksExpectedTotal: inviteLinksResult?.expectedTotalLinks,
          pendingJoinRequestsCount: inviteLinksResult?.pendingJoinRequestsCount,
          dailyStats: Array.from(dailyMap.values()).sort((a, b) =>
            a.date.localeCompare(b.date),
          ),
        };
      },
    };
    return params.syncInviteLinks
      ? withSharedTelegramReadDeadline({
          ...read,
          waitMs: SHARED_INVITE_READ_WAIT_MS,
          onTimeout: () =>
            params.syncPosts === false && collected.length
              ? {
                  channel: undefined,
                  inviteLinks: collected.map((inv) => ({
                    url: inv.url,
                    name: inv.title,
                    joinedCount: inv.usage,
                    isRevoked: inv.revoked,
                  })),
                  inviteLinksDetailed: collected.slice(),
                  inviteLinksUnavailable: false,
                  inviteLinkWarnings: ['INVITE_READ_TIMEOUT'],
                  inviteLinksScope: 'PARTIAL_ADMINS' as const,
                  inviteLinksExpectedTotal: null,
                  pendingJoinRequestsCount: null,
                  dailyStats: [],
                }
              : undefined,
          onFloodWait: (result, error) => ({
            ...result,
            inviteLinkWarnings: [
              ...(result.inviteLinkWarnings ?? []),
              this.context.getTelegramErrorCode(error),
            ],
          }),
        })
      : withTelegramReadDeadline(read);
  }

  async getChannelPostsMetrics(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    messageIds?: Array<string | number>;
    postLimit?: number;
    beforeMessageId?: string | number | null;
    postsFrom?: Date | null;
  }) {
    return withTelegramReadDeadline({
      timeoutMs: 60_000,
      label: 'Telegram post metrics read',
      create: (signal) => this.context.createClient(params, signal),
      close: (client) => this.context.closeClient(client),
      run: async (client) => {
        const resolved = params.channel
          ? await this.context.resolveStoredChannel(client, params.channel)
          : null;
        const entity = resolved
          ? resolved.entity
          : await this.context.withTimeout(
              client.getEntity(params.channelRef as string),
              this.context.telegramResolveTimeoutMs,
              'Telegram metrics channel lookup',
            );
        const requestedMessageIds = [...new Set(params.messageIds ?? [])];
        const normalizedMessageIds = requestedMessageIds
          .map((messageId) => this.context.toFiniteNumber(messageId))
          .filter(
            (messageId): messageId is number =>
              messageId != null &&
              Number.isInteger(messageId) &&
              messageId > 0 &&
              messageId <= 2_147_483_647,
          );
        if (
          requestedMessageIds.length > 0 &&
          normalizedMessageIds.length !== requestedMessageIds.length
        ) {
          throw new BadRequestException('Invalid Telegram message ID');
        }
        const messages = normalizedMessageIds.length
          ? await this.context.withTimeout(
              client.getMessages(entity, { ids: normalizedMessageIds }),
              this.context.telegramMetadataTimeoutMs,
              'Telegram post lookup by message ID',
            )
          : params.postsFrom
            ? await this.getChannelMessagesFromCutoff(client, entity, {
                postLimit: params.postLimit,
                beforeMessageId: params.beforeMessageId,
                postsFrom: params.postsFrom,
              })
            : await this.context.withTimeout(
                client.getMessages(entity, {
                  limit: Math.max(
                    1,
                    Math.min(
                      this.maxPostBackfillLimit,
                      params.postLimit || 100,
                    ),
                  ),
                  offsetId:
                    this.context.toFiniteNumber(params.beforeMessageId) != null
                      ? Number(
                          this.context.toFiniteNumber(params.beforeMessageId),
                        )
                      : 0,
                }),
                this.context.telegramMetadataTimeoutMs,
                'Telegram post metrics history lookup',
              );

        return messages
          .filter((message) => message?.id && message?.date)
          .map((message) => {
            const postDate = this.context.toTelegramDate(message.date);
            if (!postDate) return null;
            const reactionRows = Array.isArray(message?.reactions?.results)
              ? message.reactions.results
              : [];
            const reactions = reactionRows
              .map((row: any) => {
                const count = this.context.toFiniteNumber(row?.count) ?? 0;
                const rawReaction = row?.reaction;
                const reaction =
                  typeof rawReaction === 'string'
                    ? rawReaction
                    : rawReaction?.emoticon ||
                      rawReaction?.emoticonId ||
                      String(rawReaction || '');
                return { reaction, count };
              })
              .filter(
                (row: { reaction: string; count: number }) => !!row.reaction,
              );
            const reactionsCount = reactions.reduce(
              (sum: number, row: { reaction: string; count: number }) =>
                sum + row.count,
              0,
            );

            return {
              telegramMessageId: String(message.id),
              postDate,
              text: message.message || null,
              formattedText: HTMLParser.unparse(
                String(message.message || ''),
                message.entities || [],
              ),
              hasMedia: hasTelegramMessageMedia(message.media),
              mediaKind: message.media?.className
                ? String(message.media.className)
                : null,
              viewsCount: this.context.toFiniteNumber(message.views),
              forwardsCount: this.context.toFiniteNumber(message.forwards),
              reactionsCount,
              commentsCount:
                this.context.toFiniteNumber(message?.replies?.replies) ?? 0,
              reactions,
              rawMessage: message,
            };
          })
          .filter((row): row is NonNullable<typeof row> => !!row);
      },
    });
  }

  async getChannelMessagesFromCutoff(
    client: TelegramClient,
    entity: unknown,
    params: TelegramHistoryCutoff,
  ) {
    return readTelegramHistoryFromCutoff(
      (page) =>
        this.context.withTimeout(
          client.getMessages(entity as any, page),
          this.context.telegramMetadataTimeoutMs,
          'Telegram post-history page',
        ),
      params,
      {
        maxPostBackfillLimit: this.maxPostBackfillLimit,
        pageSize: this.postCutoffPageSize,
        toFiniteNumber: (value) => this.context.toFiniteNumber(value),
        toTelegramDate: (value) => this.context.toTelegramDate(value),
      },
    );
  }

  async downloadChannelMessagesMedia(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channelRef?: string;
    channel?: StoredTelegramChannelReference;
    messageIds: string[];
    /** Scheduled messages have their own id space; published history must not be read for them. */
    scheduled?: boolean;
    allowPartial?: boolean;
  }) {
    const uniqueMessageIds = [...new Set(params.messageIds)];
    if (uniqueMessageIds.length > 100)
      throw new BadRequestException(
        'Telegram media batch limit is 100 messages.',
      );
    if (!uniqueMessageIds.length) return [];
    const media: Array<{
      messageId: string;
      buffer: Buffer;
      mimeType: string;
    }> = [];
    const expiresAt = Date.now() + 180_000;
    return withSharedTelegramReadDeadline({
      key: params.session,
      timeoutMs: 180_000,
      isolated: true,
      label: 'Telegram media read',
      create: (signal) => this.context.createClient(params, signal),
      close: (client) => this.context.closeClient(client),
      onTimeout: () => {
        this.context.logger.warn('Telegram media read timed out');
        return params.allowPartial ? media.slice() : undefined;
      },
      run: async (client, ensureActive, signal) => {
        const resolved = params.channel
          ? await this.context.resolveStoredChannel(client, params.channel)
          : null;
        const entity = resolved
          ? resolved.entity
          : await client.getEntity(params.channelRef as string);
        for (let offset = 0; offset < uniqueMessageIds.length; offset += 25) {
          ensureActive();
          const chunk = uniqueMessageIds.slice(offset, offset + 25);
          let messages: any[] = [];
          try {
            const ids = chunk.map(Number);
            messages = params.scheduled
              ? ((
                  (await client.invoke(
                    new Api.messages.GetScheduledMessages({
                      peer: resolved ? resolved.peer : entity,
                      id: ids,
                    }),
                  )) as { messages?: unknown[] }
                ).messages ?? [])
              : ((await client.getMessages(entity, { ids })) as any[]);
          } catch (error) {
            ensureActive();
            this.context.logger.warn(
              `Telegram media message batch unavailable: count=${chunk.length}`,
            );
            if (!params.allowPartial) throw error;
            continue;
          }
          const byId = new Map(
            messages
              .filter((message) => message?.id && message?.media)
              .map((message) => [String(message.id), message] as const),
          );
          for (const messageId of chunk) {
            ensureActive();
            const message = byId.get(messageId);
            if (!message) continue;
            let downloaded: unknown = null;
            try {
              downloaded = await waitTelegramOperationWithTimeout(
                client.downloadMedia(message, {}),
                Math.max(1, Math.min(120_000, expiresAt - Date.now())),
                'Telegram media download',
                signal,
              );
            } catch (error) {
              ensureActive();
              this.context.logger.warn(
                `Telegram media unavailable for message=${messageId}`,
              );
              if (!params.allowPartial) throw error;
              continue;
            }
            ensureActive();
            if (!Buffer.isBuffer(downloaded)) continue;
            const mimeType = String(
              message.media?.document?.mimeType ||
                (String(message.media?.className || '').includes('Photo')
                  ? 'image/jpeg'
                  : 'application/octet-stream'),
            );
            media.push({ messageId, buffer: downloaded, mimeType });
          }
        }
        return media;
      },
    });
  }
}
