import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { TelegramSystemBotNotificationsService } from '../telegram-system-bot/telegram-system-bot-notifications.service';

/** A post still unpublished this long after its stored instant is reported. */
export const OVERDUE_POST_ALERT_AFTER_MS = 10 * 60_000;
/** Older misses are history, not news: they are never reported retroactively. */
export const OVERDUE_POST_ALERT_HORIZON_MS = 24 * 60 * 60_000;
/** A reserved row of a crashed or slow instance is taken over after this. */
export const OVERDUE_POST_ALERT_LEASE_MS = 2 * 60_000;
/** A refused or failed report is retried after this, never on every wake. */
export const OVERDUE_POST_ALERT_RETRY_MS = 15 * 60_000;
const SEND_TIMEOUT_MS = 10_000;
const PASS_BUDGET_MS = 30_000;
const BATCH = 50;

const OPEN = [
  TelegramManagedPostStatus.SCHEDULED,
  TelegramManagedPostStatus.PUBLISHING,
  TelegramManagedPostStatus.FAILED,
];

export type OverdueCause =
  | 'FLOOD'
  | 'PERMISSION'
  | 'TRANSPORT'
  | 'ERROR'
  | 'CLAIM_EXPIRED'
  | 'NOT_IN_CHANNEL'
  | 'FAILED'
  | 'NOT_DISPATCHED';

/** Posts that never went out; a sent or reconciled post is never a candidate. */
function missedWhere(now: Date, bounded: boolean) {
  return {
    status: { in: OPEN },
    scheduledAt: {
      gte: new Date(now.getTime() - OVERDUE_POST_ALERT_HORIZON_MS),
      ...(bounded
        ? { lte: new Date(now.getTime() - OVERDUE_POST_ALERT_AFTER_MS) }
        : {}),
    },
    telegramMessageIds: { isEmpty: true },
    // A post that went out but was not reconciled is not a missed post.
    telegramRemoteStatus: { not: TelegramManagedPostRemoteStatus.PUBLISHED },
    sendOperations: { none: { messageIds: { isEmpty: false } } },
    telegramChannel: { isTest: false },
    workspace: { telegramNotificationChatId: { not: null } },
  };
}

/** Raw error text varies per attempt; only its class decides a new report. */
export function overdueCause(
  post: {
    status: string;
    lastError: string | null;
    deliveryClaimOwner: string | null;
    deliveryClaimExpiresAt: Date | null;
    telegramIdVerificationStatus: string;
  },
  now: Date,
): OverdueCause {
  const error = (post.lastError ?? '').toLowerCase();
  if (error) {
    if (/flood|429|too many/.test(error)) return 'FLOOD';
    if (
      /forbidden|rights|permission|not enough|admin|chat not found|kicked|blocked/.test(
        error,
      )
    )
      return 'PERMISSION';
    if (/timeout|timed out|network|econn|socket|fetch|\b5\d\d\b/.test(error))
      return 'TRANSPORT';
    return 'ERROR';
  }
  if (
    post.deliveryClaimOwner &&
    post.deliveryClaimExpiresAt &&
    post.deliveryClaimExpiresAt <= now
  )
    return 'CLAIM_EXPIRED';
  if (post.telegramIdVerificationStatus === 'MISSING') return 'NOT_IN_CHANNEL';
  if (post.status === 'FAILED') return 'FAILED';
  return 'NOT_DISPATCHED';
}

type OverduePost = Awaited<
  ReturnType<TelegramOverduePostAlertService['candidates']>
>[number];

/**
 * Reports to the owner's linked Telegram group a post that is still not out
 * well after its time. It reads stored states only: no Telegram call to check
 * the post, no publication claim and no write to the post, so it can never hold
 * or delay publication. It runs as a due-driven task, so with no overdue post
 * pending it does not wake at all.
 */
@Injectable()
export class TelegramOverduePostAlertService {
  private readonly logger = new Logger(TelegramOverduePostAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Earliest moment a post becomes reportable, or a failed report is retried. */
  async nextDueAt(now = new Date()) {
    const [fresh, retry] = await Promise.all([
      this.prisma.telegramManagedPost.findFirst({
        where: { ...missedWhere(now, false), overdueAlert: null },
        orderBy: { scheduledAt: 'asc' },
        select: { scheduledAt: true },
      }),
      this.prisma.telegramManagedPostOverdueAlert.findFirst({
        // A retry for a post that has since gone out is not work.
        where: {
          sentAt: null,
          retryAt: { not: null },
          managedPost: missedWhere(now, false),
        },
        orderBy: { retryAt: 'asc' },
        select: { retryAt: true },
      }),
    ]);
    const times = [
      fresh?.scheduledAt
        ? new Date(fresh.scheduledAt.getTime() + OVERDUE_POST_ALERT_AFTER_MS)
        : null,
      retry?.retryAt ?? null,
    ].filter((value): value is Date => value instanceof Date);
    return times.length
      ? new Date(Math.min(...times.map((value) => value.getTime())))
      : null;
  }

  async processOverdue(now = new Date()) {
    const startedAt = Date.now();
    const posts = await this.candidates(now);
    let sent = 0;
    let failed = 0;
    for (const post of posts) {
      if (Date.now() - startedAt > PASS_BUDGET_MS) break;
      const cause = overdueCause(post, now);
      if (post.overdueAlert?.sentAt && post.overdueAlert.reasonKey === cause)
        continue;
      if (!(await this.reserve(post, cause, now))) continue;
      try {
        const result = await this.send(post, cause, now);
        if (result?.status !== 'SENT') throw new Error(String(result?.status));
        await this.prisma.telegramManagedPostOverdueAlert.updateMany({
          where: { postId: post.id, reasonKey: cause },
          data: { sentAt: new Date(), retryAt: null },
        });
        sent += 1;
      } catch (error) {
        // A report that cannot be delivered is retried later and must never
        // surface into the publication scheduler.
        failed += 1;
        this.logger.warn(
          `Overdue post report failed: ${sanitizeOperationalError(error, 'unknown')}`,
        );
        await this.prisma.telegramManagedPostOverdueAlert
          .updateMany({
            where: { postId: post.id, reasonKey: cause, sentAt: null },
            data: {
              retryAt: new Date(now.getTime() + OVERDUE_POST_ALERT_RETRY_MS),
            },
          })
          .catch(() => undefined);
      }
    }
    return { checked: posts.length, sent, failed };
  }

  /** Posts to report now: unreported or retry-due, plus reported ones to re-check. */
  async candidates(now: Date) {
    const select = {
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
      overdueAlert: {
        select: {
          reasonKey: true,
          sentAt: true,
          retryAt: true,
        },
      },
    } as const;
    // A post being sent right now (live claim) is not "not published".
    const idle = {
      OR: [
        { deliveryClaimExpiresAt: null },
        { deliveryClaimExpiresAt: { lte: now } },
      ],
    };
    const where = missedWhere(now, true);
    const [fresh, reported] = await Promise.all([
      this.prisma.telegramManagedPost.findMany({
        where: {
          ...where,
          AND: [
            idle,
            {
              OR: [
                { overdueAlert: null },
                { overdueAlert: { sentAt: null, retryAt: { lte: now } } },
              ],
            },
          ],
        },
        orderBy: { scheduledAt: 'asc' },
        take: BATCH,
        select,
      }),
      this.prisma.telegramManagedPost.findMany({
        where: {
          ...where,
          AND: [idle],
          overdueAlert: { sentAt: { not: null } },
        },
        orderBy: { scheduledAt: 'desc' },
        take: BATCH,
        select,
      }),
    ]);
    return [...fresh, ...reported];
  }

  /** Compare-and-set claim of the post's row; false means someone else has it. */
  private async reserve(post: OverduePost, cause: OverdueCause, now: Date) {
    const lease = new Date(now.getTime() + OVERDUE_POST_ALERT_LEASE_MS);
    const row = post.overdueAlert;
    if (!row) {
      try {
        await this.prisma.telegramManagedPostOverdueAlert.create({
          data: {
            postId: post.id,
            workspaceId: post.workspaceId,
            reasonKey: cause,
            retryAt: lease,
          },
        });
        return true;
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') return false;
        throw error;
      }
    }
    const taken = await this.prisma.telegramManagedPostOverdueAlert.updateMany({
      where: {
        postId: post.id,
        reasonKey: row.reasonKey,
        sentAt: row.sentAt,
        retryAt: row.retryAt,
      },
      data: { reasonKey: cause, sentAt: null, retryAt: lease },
    });
    return taken.count === 1;
  }

  private async send(post: OverduePost, cause: OverdueCause, now: Date) {
    const bot = await this.moduleRef.resolve(
      TelegramSystemBotNotificationsService,
      undefined,
      { strict: false },
    );
    const at = post.scheduledAt?.toISOString() ?? 'без времени';
    const channel = post.telegramChannel.title;
    const error = post.lastError
      ? sanitizeOperationalError(post.lastError, 'ошибка').slice(0, 160)
      : 'нет';
    const claim = !post.deliveryClaimOwner
      ? 'none'
      : post.deliveryClaimExpiresAt && post.deliveryClaimExpiresAt > now
        ? 'active'
        : 'expired';
    const reason = `${cause}; статус ${post.status}; ошибка: ${error}; claim: ${claim}; сверка: ${post.telegramIdVerificationStatus}/${post.telegramRemoteStatus}`;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('report send timeout')),
        SEND_TIMEOUT_MS,
      );
    });
    try {
      return await Promise.race([
        bot.sendToWorkspace(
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
        ),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
