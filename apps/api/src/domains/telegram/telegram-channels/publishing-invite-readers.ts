import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * How long before a publication a publishing account stops reading links. It is
 * longer than a whole nightly pass (up to 90 minutes in production), because a
 * read past its 60-second limit closes the transport it shares with sending.
 */
export const PUBLICATION_CLEARANCE_MS = 2 * 60 * 60_000;
/** An overdue post may still be retried through the same account. */
const OVERDUE_MS = 30 * 60_000;

export const isReadCutShort = (signal: unknown) =>
  getTelegramFloodWaitSeconds(signal) !== null ||
  /timed out/i.test(signal instanceof Error ? signal.message : String(signal));

/**
 * Permission of one nightly full sync to read invite links through accounts
 * that also publish, when the workspace has no other reader. Publications come
 * first: ask `blockedBy` before every read, and report every outcome to
 * `observe`. After a rate limit or a timeout the account reads no more links
 * until the next nightly sync.
 */
export class PublishingInviteReaders {
  private readonly stopped = new Set<string>();

  constructor(
    private readonly prisma: Pick<PrismaService, 'telegramManagedPost'>,
    private readonly workspaceId: string,
    private readonly now: () => number = Date.now,
  ) {}

  observe(accountId: string, ...signals: unknown[]) {
    if (signals.some(isReadCutShort)) this.stopped.add(accountId);
  }

  /** Why this account may not read links now, or null when it may. */
  async blockedBy(accountId: string) {
    if (this.stopped.has(accountId))
      return 'a Telegram rate limit or timeout stopped its link reads until the next nightly sync';
    const now = this.now();
    // Every kind of post counts, not only advertising and mutual promotion:
    // they all leave through the same transport.
    const upcoming = await this.prisma.telegramManagedPost.findFirst({
      where: {
        workspaceId: this.workspaceId,
        scheduledAt: {
          gte: new Date(now - OVERDUE_MS),
          lte: new Date(now + PUBLICATION_CLEARANCE_MS),
        },
        OR: [
          { status: { in: ['SCHEDULED', 'PUBLISHING', 'FAILED'] } },
          // A folder promotion publishes its prepared drafts.
          { status: 'DRAFT', mutualPromotionDelivery: { isNot: null } },
        ],
        telegramChannel: {
          sourceAccesses: {
            some: { sourceType: 'MTPROTO', sourceId: accountId },
          },
        },
      },
      select: { id: true },
    });
    return upcoming ? 'a publication is due soon' : null;
  }
}
