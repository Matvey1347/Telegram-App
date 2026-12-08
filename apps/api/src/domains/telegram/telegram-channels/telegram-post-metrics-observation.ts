import { Prisma, type TelegramUserAccountIntegration } from '@prisma/client';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { PublicInfoAccountRateLimit } from './telegram-public-info-observation';

export type PostMetricsProgress = {
  processedPosts: number;
  changedPosts: number;
  snapshotsCreated: number;
  imageUrlsUpdated: number;
  imageUrlsFailed: number;
};
export type PostMetricsObservationGuard = {
  signal?: AbortSignal;
  expectedChatId: string;
  beforeRemote(sourceId: string): Promise<void>;
  assertLive(tx: Prisma.TransactionClient, sourceId: string): Promise<void>;
};
export type PostMetricsSyncExecution = PostMetricsObservationGuard & {
  onChunkCommitted?(
    tx: Prisma.TransactionClient,
    progress: PostMetricsProgress,
  ): Promise<void>;
  onCommitted(
    tx: Prisma.TransactionClient,
    progress: PostMetricsProgress,
  ): Promise<void>;
};
export class StalePostMetricsObservation extends Error {}

type ChannelIdentity = {
  id: string;
  workspaceId: string;
  telegramChatId: string | null;
  username: string | null;
};
type AccountIdentity = Pick<
  TelegramUserAccountIntegration,
  'id' | 'workspaceId' | 'updatedAt' | 'telegramUserId'
>;

async function lockIdentity(
  tx: Prisma.TransactionClient,
  channel: ChannelIdentity,
  account: AccountIdentity,
  mode: 'none' | 'share' | 'update',
) {
  const channelLock =
    mode === 'update'
      ? Prisma.sql`FOR NO KEY UPDATE NOWAIT`
      : mode === 'share'
        ? Prisma.sql`FOR SHARE NOWAIT`
        : Prisma.empty;
  const sourceLock =
    mode === 'none' ? Prisma.empty : Prisma.sql`FOR SHARE NOWAIT`;
  const [current] = await tx.$queryRaw<Array<{ observedAt: Date | null }>>`
    SELECT "lastPostMetricsObservedAt" AS "observedAt" FROM "TelegramChannel"
    WHERE id=${channel.id} AND "workspaceId"=${channel.workspaceId} AND "isActive" AND "archivedAt" IS NULL
      AND "telegramChatId" IS NOT DISTINCT FROM ${channel.telegramChatId} AND "username" IS NOT DISTINCT FROM ${channel.username}
    ${channelLock}`;
  if (!current)
    throw new StalePostMetricsObservation(
      'Channel identity changed while post metrics were fetched',
    );
  const [source] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "TelegramUserAccountIntegration" WHERE id=${account.id} AND "workspaceId"=${channel.workspaceId}
      AND "isActive" AND status='connected' AND "updatedAt"=${account.updatedAt}
      AND "telegramUserId" IS NOT DISTINCT FROM ${account.telegramUserId} ${sourceLock}`;
  if (!source || account.workspaceId !== channel.workspaceId)
    throw new StalePostMetricsObservation(
      'Post metrics source changed while the data was fetched',
    );
  return current.observedAt;
}

/** Allocate an observation at the database clock before the network read; even
 * two reads in the same millisecond are ordered. A newer read supersedes late
 * replies, including an observation whose metrics happen to be unchanged. */
export class PostMetricsObservation {
  private constructor(
    private readonly prisma: PrismaService,
    private readonly channel: ChannelIdentity,
    private readonly account: AccountIdentity,
    readonly observedAt: Date,
    readonly execution?: PostMetricsObservationGuard &
      Partial<PostMetricsSyncExecution>,
  ) {}

  static async begin(
    prisma: PrismaService,
    channel: ChannelIdentity,
    account: AccountIdentity,
    execution?: PostMetricsObservationGuard & Partial<PostMetricsSyncExecution>,
  ) {
    if (
      execution &&
      (!channel.telegramChatId ||
        !normalizeTelegramChannelId(channel.telegramChatId) ||
        channel.telegramChatId !== execution.expectedChatId ||
        !account.telegramUserId)
    )
      throw new StalePostMetricsObservation(
        'Post metrics source or channel identity changed',
      );
    await execution?.beforeRemote(account.id);
    const observedAt = await prisma.$transaction(async (tx) => {
      await acquirePostgresTransactionLock(
        tx,
        `telegram-post-metrics:${JSON.stringify([channel.workspaceId, channel.id])}`,
      );
      await execution?.assertLive(tx, account.id);
      await lockIdentity(tx, channel, account, 'update');
      const [row] = await tx.$queryRaw<Array<{ observedAt: Date }>>`
        UPDATE "TelegramChannel" SET "lastPostMetricsObservedAt"=GREATEST(
          date_trunc('milliseconds',clock_timestamp() AT TIME ZONE 'UTC'), "lastPostMetricsObservedAt" + INTERVAL '1 millisecond')
        WHERE id=${channel.id} AND "workspaceId"=${channel.workspaceId} RETURNING "lastPostMetricsObservedAt" AS "observedAt"`;
      return row.observedAt;
    });
    return new PostMetricsObservation(
      prisma,
      channel,
      account,
      observedAt,
      execution,
    );
  }

  async beforeRemote() {
    this.execution?.signal?.throwIfAborted();
    await this.execution?.beforeRemote(this.account.id);
    this.execution?.signal?.throwIfAborted();
  }

  remoteOptions() {
    return this.execution
      ? {
          readOnly: true,
          expectedTelegramUserId: this.account.telegramUserId!,
          signal: this.execution.signal,
        }
      : {};
  }

  rethrowRateLimit(error: unknown) {
    const seconds = getTelegramFloodWaitSeconds(error);
    if (this.execution && this.account.telegramUserId && seconds !== null)
      throw new PublicInfoAccountRateLimit(
        this.account.id,
        this.account.telegramUserId,
        seconds * 1000,
      );
  }

  async run<T>(action: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(
      async (tx) => {
        this.execution?.signal?.throwIfAborted();
        await acquirePostgresTransactionLock(
          tx,
          `telegram-post-metrics:${JSON.stringify([this.channel.workspaceId, this.channel.id])}`,
        );
        const current = await lockIdentity(
          tx,
          this.channel,
          this.account,
          'none',
        );
        if (!current || +current !== +this.observedAt)
          throw new StalePostMetricsObservation(
            'A newer post metrics observation already exists',
          );
        const result = await action(tx);
        this.execution?.signal?.throwIfAborted();
        // Keep the long projection free of channel/account row locks. Recheck
        // identity under a short non-waiting lock at commit so publication
        // claims retain priority.
        const final = await lockIdentity(
          tx,
          this.channel,
          this.account,
          'share',
        );
        if (!final || +final !== +this.observedAt)
          throw new StalePostMetricsObservation();
        return result;
      },
      { timeout: 20_000 },
    );
  }

  async assertLive(tx: Prisma.TransactionClient) {
    await this.execution?.assertLive(tx, this.account.id);
  }

  async checkpoint(
    tx: Prisma.TransactionClient,
    progress: PostMetricsProgress,
    final = false,
  ) {
    await this.assertLive(tx);
    if (final) await this.execution?.onCommitted?.(tx, progress);
    else await this.execution?.onChunkCommitted?.(tx, progress);
  }
}
