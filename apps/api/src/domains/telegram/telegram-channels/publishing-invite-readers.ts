import { Logger } from '@nestjs/common';
import {
  isReadCutShort,
  type TelegramCarefulRead,
} from '@api/telegram/shared/mtproto/telegram-careful-reader';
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
/** Ends before the next nightly sync, even when the stop came late at night. */
export const STOP_MS = 18 * 60 * 60_000;
const STOP_KEY = 'telegram.invite_reads.stopped';

type Db = AccountPublicationDb &
  Pick<PrismaService, 'telegramUserAccountIntegration' | 'scheduledTaskLease'>;

/**
 * Permission of one nightly full sync to read invite links through accounts
 * that also publish, when the workspace has no other reader. Publications come
 * first: ask `blockedBy` before every read, pass `readOptions` to it, and report
 * every outcome to `observe`. After a rate limit or a timeout the Telegram
 * account reads no more links until the next nightly sync. The stop is stored,
 * so a restart or a second run of the same night keeps it.
 */
export class PublishingInviteReaders {
  private readonly logger = new Logger(PublishingInviteReaders.name);
  private readonly stopped = new Map<string, Error>();
  private readonly accounts = new Map<
    string,
    ReturnType<PublishingInviteReaders['load']>
  >();
  /** Until when the last permission lets an account send requests. */
  private readonly readUntil = new Map<
    string,
    { at: number; reason: string }
  >();
  private readonly reported = new Set<string>();
  private saving: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: Db,
    private readonly now: () => number = Date.now,
  ) {}

  observe(accountId: string, ...signals: unknown[]) {
    const signal = signals.find(isReadCutShort);
    if (signal !== undefined)
      this.stop(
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
          this.stopped.get(account.id) ?? this.pausedBy(account.id),
        stop: (error) => this.stop(account.id, error),
      },
    };
  }

  /** Why this account may not read links now, or null when it may. */
  async blockedBy(accountId: string) {
    await this.saving;
    const account = await this.account(accountId);
    const now = new Date(this.now());
    if (
      this.stopped.has(accountId) ||
      (await this.prisma.scheduledTaskLease.findFirst({
        where: { lockKey: account.stopKey, expiresAt: { gt: now } },
        select: { id: true },
      }))
    )
      return 'a Telegram rate limit or timeout stopped its link reads until the next nightly sync';
    const { due, attempt } = await findPublicationWork(
      this.prisma,
      account,
      now,
      new Date(now.getTime() + PUBLICATION_CLEARANCE_MS),
    );
    this.readUntil.delete(accountId);
    const close =
      attempt && attempt.at.getTime() - now.getTime() < ATTEMPT_CLEARANCE_MS;
    const reason =
      due ?? (close ? `next attempt of post ${attempt.postId}` : null);
    if (reason) {
      this.report(accountId, reason);
      return 'a publication is due soon';
    }
    if (attempt)
      this.readUntil.set(accountId, {
        at: attempt.at.getTime() - ATTEMPT_CUTOFF_MS,
        reason: `next attempt of post ${attempt.postId}`,
      });
    return null;
  }

  /** Ends a read that is still running when a post's next attempt comes close. */
  private pausedBy(accountId: string) {
    const limit = this.readUntil.get(accountId);
    if (!limit || this.now() < limit.at) return null;
    this.report(accountId, limit.reason);
    return new Error('Link read ended before a publication attempt');
  }

  /** Production keeps warnings only; ids let the post be found and corrected. */
  private report(accountId: string, reason: string) {
    const key = `${accountId}:${reason}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.logger.warn(
      `Link reads skipped for account=${accountId}: ${reason} comes first`,
    );
  }

  private stop(accountId: string, error: Error) {
    if (this.stopped.has(accountId)) return;
    this.stopped.set(accountId, error);
    const wait = (getTelegramFloodWaitSeconds(error) ?? 0) * 1000;
    const expiresAt = new Date(this.now() + Math.max(STOP_MS, wait));
    this.saving = this.saving.then(async () => {
      try {
        const { stopKey: lockKey } = await this.account(accountId);
        const state = { ownerId: accountId, expiresAt };
        await this.prisma.scheduledTaskLease.upsert({
          where: { lockKey },
          create: { lockKey, taskKey: STOP_KEY, ...state },
          update: state,
        });
      } catch {
        // This run still remembers the stop.
        this.logger.warn(
          `Link read stop could not be stored for account=${accountId}`,
        );
      }
    });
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
    return {
      stopKey: `${STOP_KEY}:${own.telegramUserId ?? accountId}`,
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
