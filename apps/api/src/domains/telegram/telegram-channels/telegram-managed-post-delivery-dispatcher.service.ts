import { TelegramManagedPostDeliveryAlertsService } from './telegram-managed-post-delivery-alerts.service';
import { managedPostDeliveryEligibility } from './managed-post-delivery-eligibility';
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { TELEGRAM_SEND_CHECKS_STOPPED_MESSAGE } from '@telegram-system/shared';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import {
  managedPostDeliveryContext,
  type ManagedPostDelivery,
} from './telegram-managed-post-delivery-context';
import { shouldSwitchAfterRateLimit } from './telegram-rate-limit-failover';
import { nextUnknownCheckAt } from './managed-post-unknown-check';

// Primary bot, reserves, system bot and MTProto: bounded so a bad channel cannot spin.
const MAX_SENDER_ATTEMPTS = 4;

export class ManagedPostDeliveryBlockedError extends Error {}
/** Uncertain checks are over: only a manual check can move this post now. */
export class ManagedPostChecksStoppedError extends ManagedPostDeliveryBlockedError {}

type Post = { id: string; workspaceId: string; telegramChannelId: string };
const DEADLINE_MS = 30_000;
const ABORT_SETTLE_MS = 2_000;
// The claim is stamped before its write, the send deadline starts after it:
// without the margin another run takes a post that is still being sent.
const CLAIM_MS = DEADLINE_MS + 10_000;

/** Durable ownership belongs to each post, never to a whole batch of channels. */
/** Waits for the outcome, whatever it is, but no longer than `ms`. */
async function settledWithin(work: Promise<unknown>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    work.catch(() => undefined),
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
      timer.unref?.();
    }),
  ]);
  clearTimeout(timer);
}

@Injectable()
export class TelegramManagedPostDeliveryDispatcherService {
  private readonly logger = new Logger(
    TelegramManagedPostDeliveryDispatcherService.name,
  );
  constructor(
    private readonly prisma: PrismaService,
    private readonly publication: TelegramManagedPostPublicationService,
    private readonly journal: TelegramManagedPostSendJournalService,
    private readonly moduleRef: ModuleRef,
    private readonly alerts?: TelegramManagedPostDeliveryAlertsService,
  ) {}

  async dispatch(post: Post) {
    const admission = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.claimAndStart(post, admission.signal),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => {
            admission.abort();
            resolve(false);
          }, 5_000);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async claimAndStart(post: Post, admission: AbortSignal) {
    const disposition = await this.journal.summarise(
      post.id,
      post.workspaceId,
      post.telegramChannelId,
    );
    admission.throwIfAborted();
    // A sender refusal is not final: the next sender may still take the post.
    if (disposition.state === 'BLOCKED' && !disposition.senderRefused)
      throw new ManagedPostDeliveryBlockedError(
        'Telegram permanently rejected this publication; correct channel access or content',
      );
    const owner = randomUUID();
    const now = new Date();
    // Past the horizon a stopped post stays stopped, whoever re-admits it.
    const checksStopped =
      disposition.state === 'UNKNOWN' &&
      !nextUnknownCheckAt(disposition.since, now);
    const claimed = await this.prisma.telegramManagedPost.updateMany({
      where: {
        id: post.id,
        workspaceId: post.workspaceId,
        telegramChannelId: post.telegramChannelId,
        scheduledAt: { lte: now },
        status: { in: ['DRAFT', 'SCHEDULED', 'FAILED', 'PUBLISHING'] },
        AND: [
          managedPostDeliveryEligibility(now),
          ...(checksStopped
            ? [
                {
                  OR: [
                    { status: { not: 'FAILED' as const } },
                    { deliveryNextAttemptAt: { not: null } },
                  ],
                },
              ]
            : []),
          {
            OR: [
              { status: { not: 'DRAFT' } },
              { mutualPromotionDelivery: { isNot: null } },
            ],
          },
          {
            OR: [
              { deliveryNextAttemptAt: null },
              { deliveryNextAttemptAt: { lte: now } },
            ],
          },
        ],
        OR: [
          { deliveryClaimExpiresAt: null },
          { deliveryClaimExpiresAt: { lte: now } },
        ],
      },
      data: {
        status: 'PUBLISHING',
        scheduleMode: 'LOCAL',
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: new Date(now.getTime() + CLAIM_MS),
        deliveryAttemptCount: { increment: 1 },
      },
    });
    // Admission has no remote side effects. A late database result must never
    // launch a send after the caller has moved on to other deadlines.
    admission.throwIfAborted();
    if (claimed.count !== 1) {
      if (checksStopped) await this.throwIfStopped(post);
      return false;
    }
    // The deadline fences future remote operations. An operation already sent
    // remains STARTED/UNKNOWN in the durable journal and is NEVER blindly retried.
    void this.run(post, owner).catch(() =>
      this.logger.error(
        'Publication recovery persistence failed; durable claim will recover on expiry',
      ),
    );
    return true;
  }

  private async throwIfStopped(post: Post) {
    const current = await this.prisma.telegramManagedPost.findFirst({
      where: { id: post.id, workspaceId: post.workspaceId },
      select: { status: true, deliveryNextAttemptAt: true },
    });
    if (current?.status === 'FAILED' && !current.deliveryNextAttemptAt)
      throw new ManagedPostChecksStoppedError(TELEGRAM_SEND_CHECKS_STOPPED_MESSAGE);
  }

  /** The 429 senders a reserve may replace for this post; empty means wait. */
  private async reserveAfterRateLimit(post: Post) {
    const { senders, pauseMs } = await this.journal.rateLimitedSenders(
      post.id,
      post.workspaceId,
      post.telegramChannelId,
    );
    const bots = senders.filter((sender) => sender.startsWith('BOT:'));
    if (!senders.length || bots.length !== senders.length) return [];
    const priority =
      (await this.prisma.telegramManagedPost.count({
        where: {
          id: post.id,
          workspaceId: post.workspaceId,
          OR: [
            { adSalePlacements: { some: {} } },
            { mutualPromotionDelivery: { isNot: null } },
          ],
        },
      })) > 0;
    if (!priority) return [];
    const tokenScoped = (
      await Promise.all(
        bots.map((sender) =>
          this.journal.tokenRateLimitedElsewhere(
            sender.slice('BOT:'.length),
            post.telegramChannelId,
          ),
        ),
      )
    ).every(Boolean);
    const channelSlotFree = await this.journal.channelSlotFree(
      post.telegramChannelId,
    );
    return shouldSwitchAfterRateLimit({
      priority,
      delayMs: pauseMs,
      tokenScoped,
      channelSlotFree,
      alreadySwitched: false,
    })
      ? senders
      : [];
  }

  /**
   * The publisher records FAILED for each refused sender, while the send fence
   * only accepts PUBLISHING: put the post back while this claim still owns it.
   */
  private async resumeClaim(post: Post, owner: string) {
    const { count } = await this.prisma.telegramManagedPost.updateMany({
      where: {
        id: post.id,
        workspaceId: post.workspaceId,
        status: { in: ['FAILED', 'PUBLISHING'] },
        deliveryClaimOwner: owner,
        deliveryClaimExpiresAt: { gt: new Date() },
      },
      data: { status: 'PUBLISHING' },
    });
    if (count !== 1)
      throw new Error('Publication ownership expired before the next sender');
  }

  /**
   * A paused sender keeps its post until the pause ends. If this claim already
   * chose a reserve and ended before the request, the next one tries the reserve
   * after the ordinary backoff; the journal still keeps it off the paused sender.
   */
  private async nextAttemptAt(
    post: Post,
    pausedUntil: Date | null,
    backoffMs: number,
    rateLimited: ReadonlySet<string>,
  ) {
    const ordinary = new Date(Date.now() + backoffMs);
    if (!pausedUntil) return ordinary;
    if (!rateLimited.size || pausedUntil <= ordinary) return pausedUntil;
    const { senders } = await this.journal.rateLimitedSenders(
      post.id,
      post.workspaceId,
      post.telegramChannelId,
    );
    return senders.some((sender) => rateLimited.has(sender))
      ? ordinary
      : pausedUntil;
  }

  private async run(post: Post, owner: string) {
    const controller = new AbortController();
    let sendersExhausted = false;
    const rateLimited = new Set<string>();
    const execute = async () => {
      const outcome = await this.journal.summarise(
        post.id,
        post.workspaceId,
        post.telegramChannelId,
      );
      if (outcome.state === 'UNKNOWN') {
        const reconciliation = await this.moduleRef.resolve<{
          reconcileManagedPostIdentities(params: {
            workspaceId: string;
            channelId: string;
            postId: string;
            explicit: boolean;
          }): Promise<unknown>;
        }>('managed-post-reconciler', undefined, { strict: false });
        await reconciliation.reconcileManagedPostIdentities({
          workspaceId: post.workspaceId,
          channelId: post.telegramChannelId,
          postId: post.id,
          explicit: true,
        });
        const recovered = await this.prisma.telegramManagedPost.findFirst({
          where: { id: post.id, workspaceId: post.workspaceId },
          select: { status: true },
        });
        if (recovered?.status === 'PUBLISHED') return;
        throw new Error(
          'Telegram outcome is uncertain; checking remote history before any resend',
        );
      }
      if (outcome.state === 'BLOCKED' && !outcome.senderRefused)
        throw new Error(
          'Telegram rejected publication; channel access or content needs correction',
        );
      const refusedSenders = new Set<string>();
      let rateSwitches = 0;
      let acceptedVia = outcome.acceptedVia;
      let premiumSender: string | undefined;
      // A definite sender refusal hands the post to the next sender inside the
      // same claim; a content refusal or an uncertain outcome never does.
      for (let attempt = 1; ; attempt++) {
        if (attempt > 1) await this.resumeClaim(post, owner);
        const delivery: ManagedPostDelivery = {
          postId: post.id,
          owner,
          signal: controller.signal,
          refusedSenders,
          rateLimited,
          acceptedVia,
          premiumFirst:
            attempt === 1 && outcome.state === 'READY' && !outcome.acceptedVia,
          premiumSender,
        };
        try {
          await managedPostDeliveryContext.run(
            delivery,
            () =>
              this.publication.publishManagedPost(
                post.workspaceId,
                post.telegramChannelId,
                post.id,
              ),
          );
          return;
        } catch (error) {
          controller.signal.throwIfAborted();
          const after = await this.journal.summarise(
            post.id,
            post.workspaceId,
            post.telegramChannelId,
          );
          if ('acceptedVia' in after) acceptedVia = after.acceptedVia;
          premiumSender = delivery.premiumSender;
          // The Premium account failed before its send began (disconnected).
          if (
            delivery.premiumFirst &&
            premiumSender &&
            after.state === 'READY'
          ) {
            refusedSenders.add(premiumSender);
            continue;
          }
          const refused =
            after.state === 'BLOCKED' &&
            'senderRefused' in after &&
            after.senderRefused;
          // A confirmed 429 may hand only the rejected operation to a reserve,
          // once per claim and only when plan 5.5 allows; otherwise it waits.
          if (!refused && after.state === 'RETRY' && rateSwitches === 0) {
            const limited = await this.reserveAfterRateLimit(post);
            if (limited.length) {
              rateSwitches += 1;
              for (const sender of limited) {
                rateLimited.add(sender);
                refusedSenders.add(sender);
              }
              continue;
            }
          }
          // Only the end of this loop means that the senders ran out; a
          // deadline or an abort leaves the post to the ordinary retry.
          if (attempt >= MAX_SENDER_ATTEMPTS || !refused) {
            sendersExhausted = refused;
            throw error;
          }
          // Only this claim's refusals are excluded: after a retry delay the
          // same sender may have its rights back.
          for (const sender of await this.journal.refusedSenders(
            post.id,
            post.workspaceId,
            post.telegramChannelId,
          ))
            refusedSenders.add(sender);
        }
      }
    };
    let timer: NodeJS.Timeout | undefined;
    let completed = false;
    const execution = execute();
    try {
      await Promise.race([
        execution,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(
              new Error(
                'Publication deadline exceeded; remote outcome requires reconciliation',
              ),
            );
          }, DEADLINE_MS);
          timer.unref?.();
        }),
      ]);
      completed = true;
    } catch (error) {
      // An aborted attempt may still be recording that it sent nothing. Without
      // that record the post would wait as an uncertain send.
      if (controller.signal.aborted)
        await settledWithin(execution, ABORT_SETTLE_MS);
      const outcome = await this.journal.summarise(
        post.id,
        post.workspaceId,
        post.telegramChannelId,
      );
      const current = await this.prisma.telegramManagedPost.findFirst({
        where: { id: post.id, workspaceId: post.workspaceId },
        select: { deliveryAttemptCount: true },
      });
      const backoff = Math.min(
        15 * 60_000,
        30_000 *
          2 **
            Math.min(5, Math.max(0, (current?.deliveryAttemptCount ?? 1) - 1)),
      );
      const retryAt =
        outcome.state === 'UNKNOWN'
          ? nextUnknownCheckAt(outcome.since)
          : outcome.state === 'BLOCKED' && !outcome.senderRefused
            ? null
            : await this.nextAttemptAt(
                post,
                outcome.retryAt,
                backoff,
                rateLimited,
              );
      const reason =
        error instanceof Error ? error.message : 'Publication failed';
      await this.prisma.telegramManagedPost.updateMany({
        where: {
          id: post.id,
          workspaceId: post.workspaceId,
          deliveryClaimOwner: owner,
          status: { not: 'PUBLISHED' },
        },
        data: {
          status: 'FAILED',
          lastError:
            outcome.state === 'UNKNOWN' && !retryAt
              ? TELEGRAM_SEND_CHECKS_STOPPED_MESSAGE
              : reason,
          deliveryNextAttemptAt: retryAt,
        },
      });
      completed = true;
      const alertState =
        outcome.state === 'BLOCKED' && outcome.senderRefused
          ? sendersExhausted
            ? 'SENDERS_EXHAUSTED'
            : 'RETRY'
          : outcome.state === 'UNKNOWN' || outcome.state === 'BLOCKED'
            ? outcome.state
            : 'RETRY';
      void this.alerts
        ?.notify(post, alertState)
        .catch(() =>
          this.logger.warn(
            'Publication failure notification could not be delivered',
          ),
        );
    } finally {
      if (timer) clearTimeout(timer);
      await this.prisma.telegramManagedPost.updateMany({
        where: { id: post.id, deliveryClaimOwner: owner },
        data: {
          deliveryClaimOwner: null,
          deliveryClaimExpiresAt: completed ? null : new Date(),
        },
      });
      notifyScheduledTaskDueWorkChanged('telegram.managed_posts.reconcile_due');
      notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    }
  }
}
