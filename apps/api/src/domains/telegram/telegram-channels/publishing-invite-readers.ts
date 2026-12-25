import { Logger } from '@nestjs/common';
import {
  isReadCutShort,
  type TelegramCarefulRead,
} from '@api/telegram/shared/mtproto/telegram-careful-reader';
import { TelegramLiveConnectionMissing } from '@api/telegram/shared/mtproto/telegram-mtproto-session.factory';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  findPublicationWork,
  type AccountPublicationDb,
} from './account-publication-work';

export { isReadCutShort };

/**
 * How long before a publication a publishing account stops reading links. It is
 * longer than a whole nightly pass (up to 90 minutes in production).
 */
export const PUBLICATION_CLEARANCE_MS = 2 * 60 * 60_000;
/**
 * Around an attempt of a post that stops before Telegram (see
 * `findPublicationWork`): no read starts this late before it...
 */
export const ATTEMPT_CLEARANCE_MS = 3 * 60_000;
/** ...and a read already running sends nothing more. One request lasts 20 s at most. */
export const ATTEMPT_CUTOFF_MS = 60_000;
/** Link reads through publishing accounts run only at night (UTC hours). */
const NIGHT_STARTS = 20;
const NIGHT_ENDS = 5;
const nextHour = (time: number, hour: number) => {
  const next = new Date(time).setUTCHours(hour, 0, 0, 0);
  return next > time ? next : next + 24 * 60 * 60_000;
};
const isNight = (time: number) =>
  nextHour(time, NIGHT_ENDS) < nextHour(time, NIGHT_STARTS);
const STOP_KEY = 'telegram.invite_reads.stopped';
/** The most link requests one Telegram account sends in a night, all workspaces together. */
export const NIGHTLY_REQUEST_LIMIT = 800;
/** Taken from the limit in advance, so a restart can lose requests but not add any. */
const REQUEST_GRANT = 100;
/** Between the starts of two link requests of one account, at least. */
export const REQUEST_PAUSE_MS = 500;
const USED_KEY = 'telegram.invite_reads.requests';

type Account = Awaited<ReturnType<PublishingInviteReaders['load']>>;

/** What all syncs of this process know about a Telegram account. */
type SharedState = {
  stops: Map<string, { error: Error; until: number; stored?: true }>;
  nextRequest: Map<string, number>;
};
const sharedStates = new WeakMap<object, SharedState>();

type Db = AccountPublicationDb &
  Pick<PrismaService, 'telegramUserAccountIntegration' | 'scheduledTaskLease'>;

/**
 * Permission of one nightly full sync to read invite links through accounts
 * that also publish, when the workspace has no other reader. Publications come
 * first: ask `blockedBy` before every read, pass `readOptions` to it, and report
 * every outcome to `observe`. After the first rate limit or timeout the Telegram
 * account reads no more links until the next night, in any workspace. The stop
 * is stored before anything continues, so a restart keeps it.
 */
export class PublishingInviteReaders {
  private readonly logger = new Logger(PublishingInviteReaders.name);
  private readonly shared: SharedState;
  private readonly accounts = new Map<
    string,
    ReturnType<PublishingInviteReaders['load']>
  >();
  /** Until when the last permission lets an account send requests. */
  private readonly readUntil = new Map<
    string,
    { at: number; reason: string }
  >();
  /** Requests each account may still send in this run. */
  private readonly granted = new Map<string, number>();
  private readonly telegramIds = new Map<string, string>();
  /** Accounts this run no longer reads through: their stored stop could not be checked. */
  private readonly closed = new Map<string, Error>();
  private readonly reported = new Set<string>();

  constructor(
    private readonly prisma: Db,
    private readonly now: () => number = Date.now,
  ) {
    this.shared = sharedStates.get(prisma) ?? {
      stops: new Map(),
      nextRequest: new Map(),
    };
    sharedStates.set(prisma, this.shared);
  }

  async observe(accountId: string, ...signals: unknown[]) {
    if (
      signals.some((signal) => signal instanceof TelegramLiveConnectionMissing)
    )
      this.report(accountId, 'no live connection to join');
    const signal = signals.find(isReadCutShort);
    if (signal !== undefined)
      await this.stop(
        accountId,
        signal instanceof Error ? signal : new Error(String(signal)),
      );
  }

  /** Added to the credentials of a link read. */
  readOptions(account: {
    id: string;
    mtprotoPublishingEnabled?: boolean | null;
  }): { carefulRead?: TelegramCarefulRead } {
    if (account.mtprotoPublishingEnabled === false) return {};
    return {
      carefulRead: {
        stoppedBy: () =>
          this.stopOf(account.id)?.error ??
          this.closed.get(account.id) ??
          this.pausedBy(account.id) ??
          this.spentBy(account.id),
        pause: async () => {
          const key = this.telegramIds.get(account.id) ?? account.id;
          const slots = this.shared.nextRequest;
          const now = this.now();
          const slot = Math.max(now, slots.get(key) ?? 0);
          slots.set(key, slot + REQUEST_PAUSE_MS);
          if (slot > now)
            await new Promise((resolve) => setTimeout(resolve, slot - now));
          // Last, right before the request: another process may have been stopped.
          await this.recallStop(account.id);
        },
        spend: () =>
          void this.granted.set(account.id, this.left(account.id) - 1),
        stop: (error) => this.stop(account.id, error),
      },
    };
  }

  /** Why this account may not read links now, or null when it may. */
  async blockedBy(accountId: string) {
    const account = await this.account(accountId);
    const now = new Date(this.now());
    if (!isNight(now.getTime()))
      return `links are read through a publishing account only from ${NIGHT_STARTS}:00 to 0${NIGHT_ENDS}:00 UTC`;
    if (this.closed.has(accountId))
      return 'the database did not answer whether its link reads are stopped';
    if (this.stopOf(accountId)) await this.store(account);
    if (
      this.stopOf(accountId) ||
      (await this.prisma.scheduledTaskLease.findFirst({
        where: { lockKey: account.stopKey, expiresAt: { gt: now } },
        select: { id: true },
      }))
    )
      return 'a Telegram rate limit or timeout stopped its link reads until the next night';
    const { due, attempt } = await findPublicationWork(
      this.prisma,
      account,
      now,
      new Date(now.getTime() + PUBLICATION_CLEARANCE_MS),
    );
    const close =
      attempt && attempt.at.getTime() - now.getTime() < ATTEMPT_CLEARANCE_MS;
    const reason =
      due ?? (close ? `next attempt of post ${attempt.postId}` : null);
    if (reason) {
      this.report(accountId, reason);
      return 'a publication is due soon';
    }
    if (this.left(accountId) < REQUEST_GRANT) {
      if (!(await this.grantRequests(account.usedKey, now))) {
        const limit = `the limit of ${NIGHTLY_REQUEST_LIMIT} link requests a night`;
        this.report(accountId, limit);
        return `${limit} is reached`;
      }
      this.granted.set(accountId, this.left(accountId) + REQUEST_GRANT);
    }
    const night = {
      at: nextHour(now.getTime(), NIGHT_ENDS),
      reason: 'the night is over',
    };
    const next = attempt && {
      at: attempt.at.getTime() - ATTEMPT_CUTOFF_MS,
      reason: `next attempt of post ${attempt.postId}`,
    };
    this.readUntil.set(accountId, next && next.at < night.at ? next : night);
    return null;
  }

  /** Ends a read still running when a post's next attempt or the morning comes. */
  private pausedBy(accountId: string) {
    const limit = this.readUntil.get(accountId);
    if (!limit || this.now() < limit.at) return null;
    this.report(accountId, limit.reason);
    return new Error(`Link read ended early: ${limit.reason}`);
  }

  private left(accountId: string) {
    return this.granted.get(accountId) ?? 0;
  }

  private spentBy(accountId: string) {
    return this.left(accountId) > 0
      ? null
      : new Error('Link read used up its granted requests');
  }

  /**
   * Takes the next part of the nightly limit. The number used so far is kept in
   * the lease's `ownerId`, so other runs and workspaces share it.
   */
  private async grantRequests(lockKey: string, now: Date) {
    const lease = this.prisma.scheduledTaskLease;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const row = await lease.findFirst({
        where: { lockKey },
        select: { ownerId: true, expiresAt: true },
      });
      const live = row && row.expiresAt > now;
      const used = (live ? Number(row.ownerId) : 0) + REQUEST_GRANT;
      if (!(used <= NIGHTLY_REQUEST_LIMIT)) return false;
      const state = {
        ownerId: String(used),
        expiresAt: live
          ? row.expiresAt
          : new Date(nextHour(now.getTime(), NIGHT_STARTS)),
      };
      // Another run may take a part at the same moment: only one write wins.
      const { count } = row
        ? await lease.updateMany({ where: { lockKey, ...row }, data: state })
        : await lease.createMany({
            data: [{ lockKey, taskKey: USED_KEY, ...state }],
            skipDuplicates: true,
          });
      if (count) return true;
    }
    return false;
  }

  /** Production keeps warnings only; ids let the post be found and corrected. */
  private report(accountId: string, reason: string) {
    const key = `${accountId}:${reason}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.logger.warn(`Link reads skipped for account=${accountId}: ${reason}`);
  }

  private stopOf(accountId: string) {
    const id = this.telegramIds.get(accountId);
    const stop = id === undefined ? undefined : this.shared.stops.get(id);
    return stop && stop.until > this.now() ? stop : undefined;
  }

  private async stop(accountId: string, error: Error) {
    if (!this.telegramIds.has(accountId)) await this.account(accountId);
    const { stops } = this.shared;
    if (!this.stopOf(accountId)) {
      const now = this.now();
      const wait = (getTelegramFloodWaitSeconds(error) ?? 0) * 1000;
      const until = Math.max(nextHour(now, NIGHT_STARTS), now + wait);
      // Closes the account for every sync of this process before the write.
      stops.set(this.telegramIds.get(accountId)!, { error, until });
    }
    await this.store(await this.account(accountId));
  }

  /** Takes over a stop another process has stored. Without an answer this run reads no more. */
  private async recallStop(accountId: string) {
    if (this.stopOf(accountId) || this.closed.has(accountId)) return;
    try {
      const { stopKey, telegramId } = await this.account(accountId);
      const row = await this.prisma.scheduledTaskLease.findUnique({
        where: { lockKey: stopKey },
        select: { expiresAt: true },
      });
      const until = row?.expiresAt.getTime() ?? 0;
      if (until <= this.now() || this.stopOf(accountId)) return;
      const error = new Error('Another process stopped the link reads');
      this.shared.stops.set(telegramId, { error, until, stored: true });
    } catch {
      this.closed.set(accountId, new Error('Link read stop is unknown'));
      this.report(accountId, 'the stored stop could not be read');
    }
  }

  /** Until this succeeds the account stays closed, and every check tries again. */
  private async store({ telegramId, stopKey: lockKey }: Account) {
    const stop = this.shared.stops.get(telegramId);
    if (!stop || stop.stored) return;
    const state = { ownerId: telegramId, expiresAt: new Date(stop.until) };
    try {
      await this.prisma.scheduledTaskLease.upsert({
        where: { lockKey },
        create: { lockKey, taskKey: STOP_KEY, ...state },
        update: state,
      });
      stop.stored = true;
    } catch {
      this.logger.warn(`Link read stop is not stored yet: ${lockKey}`);
    }
  }

  private account(accountId: string) {
    const known = this.accounts.get(accountId);
    if (known) return known;
    const loading = this.load(accountId).catch((error: unknown) => {
      this.accounts.delete(accountId);
      throw error;
    });
    this.accounts.set(accountId, loading);
    return loading;
  }

  /** One Telegram account can be connected in several workspaces and shares one connection. */
  private async load(accountId: string) {
    const model = this.prisma.telegramUserAccountIntegration;
    const own = await model.findUniqueOrThrow({
      where: { id: accountId },
      select: { workspaceId: true, telegramUserId: true },
    });
    const same = own.telegramUserId
      ? await model.findMany({
          where: { telegramUserId: own.telegramUserId },
          select: { id: true, workspaceId: true },
        })
      : [];
    const telegramId = own.telegramUserId ?? accountId;
    this.telegramIds.set(accountId, telegramId);
    return {
      telegramId,
      stopKey: `${STOP_KEY}:${telegramId}`,
      usedKey: `${USED_KEY}:${telegramId}`,
      integrationIds: [...new Set([accountId, ...same.map(({ id }) => id)])],
      workspaceIds: [
        ...new Set([
          own.workspaceId,
          ...same.map(({ workspaceId }) => workspaceId),
        ]),
      ],
    };
  }
}
