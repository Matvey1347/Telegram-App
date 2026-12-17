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

/** A channel is checked only once its earliest local post is this close. */
export const RIGHTS_PRECHECK_HORIZON_MS = 60 * 60_000;
/** A bot–channel check is reused this long (plan 5.2). */
export const RIGHTS_PRECHECK_TTL_MS = 30 * 60_000;
/** A check that could not reach Telegram is retried after this. */
export const RIGHTS_PRECHECK_RETRY_MS = 5 * 60_000;
const CHANNEL_LIMIT = 50;
const PASS_BUDGET_MS = 20_000;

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
 * lost the right to post. It is a separate maintenance lane: it takes no
 * publication claim, never delays a send, and a lost right between this check
 * and the send is still found by the send itself. Channels without a local
 * post inside the horizon, and without bot publishers, cost no Telegram call.
 */
@Injectable()
export class TelegramPublisherRightsPrecheckService {
  private readonly logger = new Logger(
    TelegramPublisherRightsPrecheckService.name,
  );
  /** Process-local back-off after a check that could not reach Telegram. */
  private readonly retryAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly sourceAccess: TelegramSourceAccessService,
    private readonly botApi: TelegramBotApiClient,
    private readonly alerts: TelegramManagedPostDeliveryAlertsService,
  ) {}

  async nextDueAt(now = new Date()) {
    const due = (await this.plan(now)).map((entry) => entry.dueAt);
    return due.length
      ? new Date(Math.min(...due.map((value) => value.getTime())))
      : null;
  }

  async processUpcoming(now = new Date()) {
    const startedAt = Date.now();
    const result = { checked: 0, warned: 0, unknown: 0 };
    const due = (await this.plan(now)).filter(
      (entry) => entry.dueAt.getTime() <= now.getTime(),
    );
    for (const entry of due) {
      if (Date.now() - startedAt > PASS_BUDGET_MS) break;
      try {
        const outcome = await this.checkChannel(entry, now);
        result.checked += 1;
        result.unknown += outcome.unknown;
        result.warned += outcome.warned ? 1 : 0;
        if (outcome.unknown)
          this.retryAt.set(
            entry.channelId,
            now.getTime() + RIGHTS_PRECHECK_RETRY_MS,
          );
        else this.retryAt.delete(entry.channelId);
      } catch (error) {
        // Best effort: a failed check never reaches the publication lane.
        this.retryAt.set(
          entry.channelId,
          now.getTime() + RIGHTS_PRECHECK_RETRY_MS,
        );
        this.logger.warn(
          `Publisher rights pre-check failed: ${sanitizeOperationalError(error)}`,
        );
      }
    }
    return result;
  }

  /** Channels with an upcoming local post and bot publishers, soonest first. */
  private async plan(now: Date) {
    const groups = await this.prisma.telegramManagedPost.groupBy({
      by: ['telegramChannelId'],
      where: {
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        scheduledAt: { gt: now },
        telegramMessageIds: { isEmpty: true },
        telegramChannel: {
          is: {
            isActive: true,
            sourceAccesses: { some: { sourceType: TelegramSourceType.BOT } },
          },
        },
      },
      _min: { scheduledAt: true },
      orderBy: { _min: { scheduledAt: 'asc' } },
      take: CHANNEL_LIMIT,
    });
    if (!groups.length) return [];
    const rows: Row[] = await this.prisma.telegramChannelSourceAccess.findMany({
      where: {
        channelId: { in: groups.map((group) => group.telegramChannelId) },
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
    return groups.flatMap((group) => {
      const earliest = group._min.scheduledAt;
      const bots = rows.filter(
        (row) => row.channelId === group.telegramChannelId,
      );
      if (!earliest || !bots.length) return [];
      const freshUntil = Math.min(
        ...bots.map((bot) =>
          bot.lastCheckedAt
            ? bot.lastCheckedAt.getTime() + RIGHTS_PRECHECK_TTL_MS
            : 0,
        ),
      );
      const dueAt = Math.max(
        earliest.getTime() - RIGHTS_PRECHECK_HORIZON_MS,
        freshUntil,
        this.retryAt.get(group.telegramChannelId) ?? 0,
      );
      return [
        { channelId: group.telegramChannelId, bots, dueAt: new Date(dueAt) },
      ];
    });
  }

  private async checkChannel(
    entry: { channelId: string; bots: Row[] },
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
    if (!channel || !chatId) return { unknown: 0, warned: false };
    const botIds = new Map<string, number>();
    let unknown = 0;
    const usable = new Map<string, boolean>();
    for (const bot of entry.bots) {
      const fresh =
        bot.lastCheckedAt &&
        now.getTime() - bot.lastCheckedAt.getTime() < RIGHTS_PRECHECK_TTL_MS;
      if (fresh) {
        usable.set(bot.sourceId, bot.canPostMessages);
        continue;
      }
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
    if (!state) return { unknown, warned: false };
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: {
        telegramChannelId: channel.id,
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        scheduledAt: { gt: now },
        telegramMessageIds: { isEmpty: true },
      },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      select: { id: true, workspaceId: true, telegramChannelId: true },
    });
    if (!post) return { unknown, warned: false };
    try {
      await this.alerts.notify(post, state);
    } catch (error) {
      this.logger.warn(
        `Publisher rights warning not stored: ${sanitizeOperationalError(error)}`,
      );
      return { unknown, warned: false };
    }
    return { unknown, warned: true };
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
