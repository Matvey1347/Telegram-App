import { Injectable, Logger } from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  TelegramBotApiClient,
  TelegramBotApiError,
} from '../../../telegram/shared/bot/telegram-bot-api.client';
import { TelegramSourceAccessService } from '../../../telegram/shared/imports/telegram-source-access.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramManagedPostDeliveryAlertsService } from './telegram-managed-post-delivery-alerts.service';
import { TelegramPublisherRightsPrecheckState } from './telegram-publisher-rights-precheck.state';

/** A channel is checked only once its earliest local post is this close. */
export const RIGHTS_PRECHECK_HORIZON_MS = 60 * 60_000;
/** A bot–channel check is reused this long (plan 5.2). */
export const RIGHTS_PRECHECK_TTL_MS = 30 * 60_000;
/** A check that could not reach Telegram is retried after this. */
export const RIGHTS_PRECHECK_RETRY_MS = 5 * 60_000;
const HORIZON_POST_LIMIT = 1000;
const WARN_POST_LIMIT = 20;
const PASS_BUDGET_MS = 20_000;

type Post = {
  id: string;
  workspaceId: string;
  telegramChannelId: string;
  scheduledAt: Date;
};

type Row = {
  channelId: string;
  sourceId: string;
  publishingOrder: number | null;
  canPostMessages: boolean;
  lastCheckedAt: Date | null;
};

/**
 * Looks at the Bot API rights of a channel's bot publishers shortly before its
 * local posts are due, and warns the owner when the primary bot or every bot
 * lost the right to post. It is its own maintenance lane: it takes no
 * publication claim, never delays a send, and a lost right between this check
 * and the send is still found by the send itself. Channels without a local
 * post inside the horizon, and without bot publishers, cost no Telegram call.
 */
@Injectable()
export class TelegramPublisherRightsPrecheckService {
  private readonly logger = new Logger(
    TelegramPublisherRightsPrecheckService.name,
  );
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly sourceAccess: TelegramSourceAccessService,
    private readonly botApi: TelegramBotApiClient,
    private readonly alerts: TelegramManagedPostDeliveryAlertsService,
    private readonly state: TelegramPublisherRightsPrecheckState,
  ) {}

  async nextDueAt(now = new Date()) {
    const { channels, entersAt } = await this.plan(now);
    const times = [...channels.map((entry) => entry.dueAt), entersAt]
      .filter((value): value is Date => value instanceof Date)
      .map((value) => value.getTime());
    return times.length ? new Date(Math.min(...times)) : null;
  }

  async processUpcoming(now = new Date()) {
    const startedAt = Date.now();
    const result = { checked: 0, warned: 0, unknown: 0 };
    const due = (await this.plan(now)).channels.filter(
      (entry) => entry.dueAt.getTime() <= now.getTime(),
    );
    for (const entry of due) {
      if (Date.now() - startedAt > PASS_BUDGET_MS) break;
      const retry = now.getTime() + RIGHTS_PRECHECK_RETRY_MS;
      try {
        const outcome = await this.checkChannel(entry, now);
        result.checked += 1;
        result.unknown += outcome.unknown;
        result.warned += outcome.warned;
        if (outcome.unknown || outcome.failed || outcome.skipped) {
          // Not fully evaluated: look again soon, never sooner than needed.
          this.state.retryAt.set(
            entry.channelId,
            outcome.skipped ? now.getTime() + RIGHTS_PRECHECK_TTL_MS : retry,
          );
        } else {
          this.state.retryAt.delete(entry.channelId);
        }
      } catch (error) {
        // Best effort: a failed check never reaches the publication lane.
        this.state.retryAt.set(entry.channelId, retry);
        this.logger.warn(
          `Publisher rights pre-check failed: ${sanitizeOperationalError(error)}`,
        );
      }
    }
    return result;
  }

  /**
   * Channels with local posts inside the horizon, and when the next post
   * enters it. A channel is due when its bot rights are stale or a post
   * entered the horizon since its last full evaluation; the warning for each
   * post does not wait for the rights' TTL.
   */
  private async plan(now: Date) {
    const horizonEnd = new Date(now.getTime() + RIGHTS_PRECHECK_HORIZON_MS);
    const base = {
      status: 'SCHEDULED' as const,
      scheduleMode: 'LOCAL',
      telegramMessageIds: { isEmpty: true },
      telegramChannel: {
        is: {
          isActive: true,
          sourceAccesses: { some: { sourceType: TelegramSourceType.BOT } },
        },
      },
    };
    const [posts, next] = await Promise.all([
      this.prisma.telegramManagedPost.findMany({
        where: { ...base, scheduledAt: { gt: now, lte: horizonEnd } },
        orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
        take: HORIZON_POST_LIMIT,
        select: {
          id: true,
          workspaceId: true,
          telegramChannelId: true,
          scheduledAt: true,
        },
      }),
      this.prisma.telegramManagedPost.findFirst({
        where: { ...base, scheduledAt: { gt: horizonEnd } },
        orderBy: { scheduledAt: 'asc' },
        select: { scheduledAt: true },
      }),
    ]);
    const entersAt = next?.scheduledAt
      ? new Date(next.scheduledAt.getTime() - RIGHTS_PRECHECK_HORIZON_MS)
      : null;
    if (posts.length >= HORIZON_POST_LIMIT)
      this.logger.warn(
        `Publisher rights pre-check saw ${HORIZON_POST_LIMIT} posts in the horizon; later ones wait for earlier posts to leave it`,
      );
    for (const [id, at] of this.state.handledPosts)
      if (at <= now.getTime()) this.state.handledPosts.delete(id);
    const byChannel = new Map<string, Post[]>();
    for (const post of posts) {
      if (!post.scheduledAt) continue;
      const list = byChannel.get(post.telegramChannelId) ?? [];
      list.push({ ...post, scheduledAt: post.scheduledAt });
      byChannel.set(post.telegramChannelId, list);
    }
    if (!byChannel.size) return { channels: [], entersAt };
    const rows: Row[] = await this.prisma.telegramChannelSourceAccess.findMany({
      where: {
        channelId: { in: [...byChannel.keys()] },
        sourceType: TelegramSourceType.BOT,
      },
      select: {
        channelId: true,
        sourceId: true,
        publishingOrder: true,
        canPostMessages: true,
        lastCheckedAt: true,
      },
    });
    const channels = [...byChannel].flatMap(([channelId, channelPosts]) => {
      const bots = rows.filter((row) => row.channelId === channelId);
      if (!bots.length) return [];
      const refreshAt = Math.min(
        ...bots.map((bot) =>
          bot.lastCheckedAt
            ? bot.lastCheckedAt.getTime() + RIGHTS_PRECHECK_TTL_MS
            : 0,
        ),
      );
      const unhandled = channelPosts.some((post) => this.isUnhandled(post));
      // "Now", never the epoch: the scheduler records each deadline as one
      // occurrence and would skip a value it has already run.
      const dueAt = Math.max(
        unhandled ? now.getTime() : refreshAt || now.getTime(),
        this.state.retryAt.get(channelId) ?? 0,
      );
      return [{ channelId, bots, posts: channelPosts, dueAt: new Date(dueAt) }];
    });
    return { channels, entersAt };
  }

  /** New, moved or not yet evaluated: a post is seen by id and stored time. */
  private isUnhandled(post: Post) {
    return this.state.handledPosts.get(post.id) !== post.scheduledAt.getTime();
  }

  private async checkChannel(
    entry: { channelId: string; bots: Row[]; posts: Post[] },
    now: Date,
  ) {
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: entry.channelId, isActive: true },
      select: {
        id: true,
        workspaceId: true,
        username: true,
        telegramChatId: true,
      },
    });
    const chatId = channel ? this.access.botChatId(channel) : null;
    // Nothing to ask Telegram about: look again after a full TTL, not hot.
    if (!channel || !chatId)
      return { unknown: 0, warned: 0, failed: false, skipped: true };
    const botIds = new Map<string, number>();
    let unknown = 0;
    let refreshed = false;
    const usable = new Map<string, boolean>();
    for (const bot of entry.bots) {
      const fresh =
        bot.lastCheckedAt &&
        now.getTime() - bot.lastCheckedAt.getTime() < RIGHTS_PRECHECK_TTL_MS;
      if (fresh) {
        usable.set(bot.sourceId, bot.canPostMessages);
        continue;
      }
      refreshed = true;
      try {
        const token = await this.access.botTokenForSource(
          channel.workspaceId,
          bot.sourceId,
        );
        let botId = botIds.get(token);
        if (botId === undefined) {
          botId = (await this.botApi.getMe(token)).id;
          botIds.set(token, botId);
        }
        const member = await this.botApi.getChatMember(
          token,
          chatId,
          String(botId),
        );
        const normalized = this.sourceAccess.normalizeBotPermissions(member);
        await this.sourceAccess.upsertAccess({
          workspaceId: channel.workspaceId,
          channelId: channel.id,
          sourceId: bot.sourceId,
          sourceType: TelegramSourceType.BOT,
          role: normalized.role,
          permissions: normalized.permissions,
          rawPermissions: member,
        });
        usable.set(bot.sourceId, normalized.permissions.canPostMessages);
      } catch (error) {
        if (!isDefiniteRefusal(error)) {
          unknown += 1;
          usable.set(bot.sourceId, true); // unverified: benefit of the doubt
          continue;
        }
        await this.prisma.telegramChannelSourceAccess.updateMany({
          where: {
            channelId: channel.id,
            sourceId: bot.sourceId,
            sourceType: TelegramSourceType.BOT,
          },
          data: {
            canPostMessages: false,
            canEditMessages: false,
            canDeleteMessages: false,
            lastCheckedAt: now,
          },
        });
        usable.set(bot.sourceId, false);
      }
    }
    const state = rightsState(entry.bots, usable);
    // New rights verdicts apply to every post of the window; otherwise only
    // posts not evaluated yet (new, moved, or left over by the per-pass cap).
    if (refreshed)
      for (const post of entry.posts) this.state.handledPosts.delete(post.id);
    const targets = entry.posts.filter((post) => this.isUnhandled(post));
    let warned = 0;
    let failed = false;
    for (const post of state ? targets.slice(0, WARN_POST_LIMIT) : targets) {
      try {
        if (state)
          await this.alerts.notify(
            {
              id: post.id,
              workspaceId: post.workspaceId,
              telegramChannelId: post.telegramChannelId,
            },
            state,
          );
        if (state) warned += 1;
        this.state.handledPosts.set(post.id, post.scheduledAt.getTime());
      } catch (error) {
        failed = true;
        this.logger.warn(
          `Publisher rights warning not stored: ${sanitizeOperationalError(error)}`,
        );
      }
    }
    return { unknown, warned, failed, skipped: false };
  }
}

/** Telegram answered and refused; network errors and 429 are not an answer. */
function isDefiniteRefusal(error: unknown) {
  return (
    error instanceof TelegramBotApiError &&
    error.kind !== 'TRANSIENT' &&
    error.errorCode !== 429
  );
}

function rightsState(bots: Row[], usable: Map<string, boolean>) {
  if (![...usable.values()].some(Boolean)) return 'RIGHTS_LOST' as const;
  const primary = bots.find((bot) => bot.publishingOrder === 1);
  if (primary && usable.get(primary.sourceId) === false)
    return 'RIGHTS_PRIMARY_LOST' as const;
  return null;
}
