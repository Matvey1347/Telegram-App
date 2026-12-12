import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { TelegramSystemBotNotificationsService } from '../telegram-system-bot/telegram-system-bot-notifications.service';

/** A post still unpublished this long after its stored instant is reported. */
export const OVERDUE_POST_ALERT_AFTER_MS = 10 * 60_000;
/** Older misses are history, not news: they are never reported retroactively. */
export const OVERDUE_POST_ALERT_HORIZON_MS = 24 * 60 * 60_000;
const BATCH = 50;

const OPEN = [
  TelegramManagedPostStatus.SCHEDULED,
  TelegramManagedPostStatus.PUBLISHING,
  TelegramManagedPostStatus.FAILED,
];

type OverduePost = Awaited<
  ReturnType<TelegramOverduePostAlertService['candidates']>
>[number];

/**
 * Reports to the owner's linked Telegram group a post that is still not out
 * well after its time. It reads stored states only: no Telegram call, no claim
 * and no write to the post, so it can never hold or delay publication.
 */
@Injectable()
export class TelegramOverduePostAlertService {
  private readonly logger = new Logger(TelegramOverduePostAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async processOverdue(now = new Date()) {
    const posts = await this.candidates(now);
    if (posts.length === 0) return { checked: 0, sent: 0, failed: 0 };
    const known = new Map(
      (
        await this.prisma.telegramManagedPostOverdueAlert.findMany({
          where: { postId: { in: posts.map((post) => post.id) } },
          select: { postId: true, reasonKey: true },
        })
      ).map((row) => [row.postId, row.reasonKey]),
    );
    let sent = 0;
    let failed = 0;
    for (const post of posts) {
      const reason = this.reason(post, now);
      const reasonKey = createHash('sha256')
        .update(reason.stable)
        .digest('hex')
        .slice(0, 16);
      if (known.get(post.id) === reasonKey) continue;
      try {
        const result = await this.send(post, reason.text);
        if (result?.status !== 'SENT') {
          failed += 1;
          continue;
        }
        await this.prisma.telegramManagedPostOverdueAlert.upsert({
          where: { postId: post.id },
          create: { postId: post.id, workspaceId: post.workspaceId, reasonKey },
          update: { reasonKey, notifiedAt: now },
        });
        sent += 1;
      } catch (error) {
        // A report that cannot be delivered is retried on the next pass and
        // must never surface into the publication scheduler.
        failed += 1;
        this.logger.warn(
          `Overdue post report failed: ${sanitizeOperationalError(error, 'unknown')}`,
        );
      }
    }
    return { checked: posts.length, sent, failed };
  }

  candidates(now: Date) {
    return this.prisma.telegramManagedPost.findMany({
      where: {
        status: { in: OPEN },
        scheduledAt: {
          gte: new Date(now.getTime() - OVERDUE_POST_ALERT_HORIZON_MS),
          lte: new Date(now.getTime() - OVERDUE_POST_ALERT_AFTER_MS),
        },
        telegramMessageIds: { isEmpty: true },
        // A post that went out but was not reconciled is not a missed post.
        telegramRemoteStatus: {
          not: TelegramManagedPostRemoteStatus.PUBLISHED,
        },
        sendOperations: { none: { messageIds: { isEmpty: false } } },
        telegramChannel: { isTest: false },
        workspace: { telegramNotificationChatId: { not: null } },
      },
      orderBy: { scheduledAt: 'asc' },
      take: BATCH,
      select: {
        id: true,
        workspaceId: true,
        title: true,
        status: true,
        scheduledAt: true,
        lastError: true,
        deliveryClaimOwner: true,
        deliveryClaimExpiresAt: true,
        telegramIdVerificationStatus: true,
        telegramRemoteStatus: true,
        telegramChannel: { select: { title: true } },
      },
    });
  }

  private reason(post: OverduePost, now: Date) {
    const claim = !post.deliveryClaimOwner
      ? 'none'
      : post.deliveryClaimExpiresAt && post.deliveryClaimExpiresAt > now
        ? 'active'
        : 'expired';
    const error = post.lastError
      ? sanitizeOperationalError(post.lastError, 'ошибка').slice(0, 160)
      : 'нет';
    const verification = `${post.telegramIdVerificationStatus}/${post.telegramRemoteStatus}`;
    return {
      // The claim phase drifts with time alone, so it is shown but not part of
      // the identity of the cause.
      stable: [post.status, error, verification].join('|'),
      text: [
        `статус ${post.status}`,
        `ошибка: ${error}`,
        `claim: ${claim}`,
        `сверка: ${verification}`,
      ].join('; '),
    };
  }

  private async send(post: OverduePost, reason: string) {
    const bot = await this.moduleRef.resolve(
      TelegramSystemBotNotificationsService,
      undefined,
      { strict: false },
    );
    const at = post.scheduledAt?.toISOString() ?? 'без времени';
    const channel = post.telegramChannel.title;
    return bot.sendToWorkspace(
      post.workspaceId,
      [
        '🚨 Пост не вышел вовремя',
        `Канал: ${channel}`,
        `Пост: ${post.title} (${post.id})`,
        `Запланирован: ${at}`,
        `Причина: ${reason}`,
        '',
        `Для T3 Code: Исправь публикацию поста ${post.id} в канале «${channel}» (план ${at}); ${reason}.`,
      ].join('\n'),
    );
  }
}
