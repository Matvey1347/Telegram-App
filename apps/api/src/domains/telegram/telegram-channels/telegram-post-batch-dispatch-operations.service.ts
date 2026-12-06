import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { TelegramPostBatchDispatchReceipt } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import type { TelegramPostBatchDispatchOperationDto } from './telegram-post-batch.dto';
import {
  TelegramPostBatchDispatchService,
  type DispatchPost,
  type PreparedBatchDispatch,
} from './telegram-post-batch-dispatch.service';
import {
  normalizedBatchPost,
  unique,
  validateLimits,
  validatePost,
} from './telegram-post-batch-input';
import {
  postBatchInvalid,
  postBatchLimitExceeded,
} from './telegram-post-batch.errors';
import { validatePostBatchContent } from './telegram-post-batch-content-policy';

const receiptSelect = {
  id: true,
  clientCommandId: true,
  batchId: true,
  queuedDeliveries: true,
  acceptedAt: true,
} as const;

type ReceiptRow = Prisma.TelegramPostBatchDispatchReceiptGetPayload<{
  select: typeof receiptSelect;
}>;
type CommandScope = {
  workspaceId: string;
  actorUserId: string;
  clientCommandId: string;
};

// The count limit alone allows 5,000 copies of a maximum-sized post. Bound
// the logical expansion (not network/download bytes) before source preflight:
// one logical row plus managed post + revision per delivery, with a
// conservative 1 KiB allowance for metadata in each delivery's row trio.
const MAX_EXPANDED_BATCH_BYTES = 64 * 1024 * 1024;

function assertExpansionWithinBudget(
  posts: ReturnType<typeof normalizedBatchPost>[],
  channelCount: number,
) {
  let expandedBytes = 0;
  for (const post of posts) {
    const contentBytes = Buffer.byteLength(
      JSON.stringify({
        title: post.title,
        iconId: post.iconId,
        text: post.text,
        imageUrls: post.imageUrls,
        mediaItems: post.mediaItems,
        buttonRows: post.buttonRows,
      }),
      'utf8',
    );
    // Overrides exist only on the logical post, never on each managed
    // post/revision copy. Avoid penalizing valid 100-channel time overrides.
    const overridesBytes = Buffer.byteLength(
      JSON.stringify(post.channelOverrides),
      'utf8',
    );
    expandedBytes +=
      contentBytes * (1 + 2 * channelCount) +
      overridesBytes +
      1024 * channelCount;
    if (expandedBytes > MAX_EXPANDED_BATCH_BYTES)
      throw postBatchLimitExceeded(
        'This publication batch has too much expanded content. Split it into smaller batches or reduce its content or target channels.',
      );
  }
}

function receipt(row: ReceiptRow): TelegramPostBatchDispatchReceipt {
  return { ...row, acceptedAt: row.acceptedAt.toISOString() };
}

function replay(
  row: ReceiptRow & { requestFingerprint: string },
  fingerprint: string,
) {
  if (row.requestFingerprint !== fingerprint)
    throw new ConflictException(
      'This publication command was already accepted with different content',
    );
  // Explicit projection: do not return payload fingerprints.
  return receipt({
    id: row.id,
    clientCommandId: row.clientCommandId,
    batchId: row.batchId,
    queuedDeliveries: row.queuedDeliveries,
    acceptedAt: row.acceptedAt,
  });
}

function canonicalInstant(value: string | null | undefined) {
  if (!value) return null;
  const time = new Date(value);
  if (
    !/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(value) ||
    !Number.isFinite(time.getTime())
  )
    throw postBatchInvalid(
      'Scheduled publication times require an explicit timezone offset',
    );
  return time.toISOString();
}

function normalizeCommand(
  dto: TelegramPostBatchDispatchOperationDto,
  workspaceId: string,
) {
  const channelIds = unique(dto.channelIds);
  if (channelIds.length !== dto.channelIds.length)
    throw postBatchInvalid('Channels must be unique');
  validateLimits(dto.posts.length, channelIds.length);
  if (!channelIds.length || !dto.posts.length)
    throw postBatchInvalid('Choose at least one post and one channel');
  const title = dto.title.trim();
  if (!title) throw postBatchInvalid('Enter a publication batch title');
  // Validate even on a replay, without requiring its previously accepted
  // schedule to still be in the future.
  dto.posts.forEach(validatePostBatchContent);
  const inputs = dto.posts.map((post) => ({
    ...post,
    scheduledAt: canonicalInstant(post.scheduledAt),
    deleteAfterHours:
      post.deleteAfterHours === undefined
        ? (24 as const)
        : post.deleteAfterHours,
    channelOverrides: post.channelOverrides
      .map((override) => ({
        telegramChannelId: override.telegramChannelId,
        ...(override.action && { action: override.action }),
        ...(override.scheduledAt && {
          scheduledAt: canonicalInstant(override.scheduledAt),
        }),
      }))
      .sort((left, right) =>
        left.telegramChannelId < right.telegramChannelId
          ? -1
          : left.telegramChannelId > right.telegramChannelId
            ? 1
            : 0,
      ),
  }));
  const normalizedPosts = inputs.map((post, position) =>
    normalizedBatchPost(post, workspaceId, position),
  );
  const defaultDeleteAfterHours =
    dto.defaultDeleteAfterHours === undefined
      ? 24
      : dto.defaultDeleteAfterHours;
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        title,
        channelIds,
        defaultDeleteAfterHours,
        posts: normalizedPosts,
      }),
    )
    .digest('hex');
  return {
    title,
    channelIds,
    defaultDeleteAfterHours,
    inputs,
    normalizedPosts,
    fingerprint,
  };
}

@Injectable()
export class TelegramPostBatchDispatchOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly dispatcher: TelegramPostBatchDispatchService,
  ) {}

  async admit(
    userId: string,
    dto: TelegramPostBatchDispatchOperationDto,
  ): Promise<TelegramPostBatchDispatchReceipt> {
    const membership =
      await this.workspace.resolveWorkspaceMembershipForUser(userId);
    const workspaceId = membership.workspaceId;
    const scope = {
      workspaceId,
      actorUserId: userId,
      clientCommandId: dto.clientCommandId.toLowerCase(),
    };
    const normalized = normalizeCommand(dto, workspaceId);
    const previous = await this.previous(this.prisma, scope);
    if (previous) {
      const accepted = replay(previous, normalized.fingerprint);
      // Re-arm a lost local wake after a successful commit/replay.
      notifyScheduledTaskDueWorkChanged('telegram.post_batches.lifecycle');
      return accepted;
    }

    // A prior receipt always takes precedence over today's admission budget.
    assertExpansionWithinBudget(
      normalized.normalizedPosts,
      normalized.channelIds.length,
    );

    const posts = normalized.normalizedPosts.map((post) => ({
      id: randomUUID(),
      ...post,
    }));
    const dispatchPosts: DispatchPost[] = posts.map((post) => ({
      ...post,
      mediaItems: post.mediaItems,
      buttonRows: post.buttonRows,
      channelOverrides: post.channelOverrides,
    }));
    const iconIds = unique(
      posts.flatMap(({ iconId }) => (iconId ? [iconId] : [])),
    );
    let prepared: PreparedBatchDispatch;
    try {
      const now = new Date();
      normalized.inputs.forEach((post) =>
        validatePost(post, normalized.channelIds, now),
      );
      await this.requireIcons(this.prisma, workspaceId, iconIds);
      // Source capability reads happen before the atomic write transaction.
      prepared = await this.dispatcher.prepare(workspaceId, {
        channelIds: normalized.channelIds,
        posts: dispatchPosts,
      });
    } catch (error) {
      // A concurrent exact command may have committed while our preflight
      // observed a changed channel or elapsed booking time. The saved receipt
      // remains authoritative and never creates a second batch.
      const raced = await this.previous(this.prisma, scope);
      if (!raced) throw error;
      const accepted = replay(raced, normalized.fingerprint);
      notifyScheduledTaskDueWorkChanged('telegram.post_batches.lifecycle');
      return accepted;
    }

    const accepted = await this.prisma.$transaction(
      async (tx) => {
        await acquirePostgresTransactionLock(
          tx,
          `post-batch-dispatch:${workspaceId}:${userId}:${scope.clientCommandId}`,
        );
        const raced = await this.previous(tx, scope);
        if (raced) return replay(raced, normalized.fingerprint);
        // Serialize overlapping batch allocations in one stable order. NO
        // KEY UPDATE permits the FK KEY SHARE locks for managed rows, but
        // prevents channel archive/update through the acceptance boundary.
        // No Telegram/network work takes place while these rows are locked.
        const lockedChannels = await tx.$queryRaw<
          PreparedBatchDispatch['channels']
        >`
          SELECT "id", "assignedMemberId" FROM "TelegramChannel"
          WHERE "workspaceId" = ${workspaceId}
            AND "id" IN (${Prisma.join(normalized.channelIds)})
            AND "isActive" = TRUE AND "archivedAt" IS NULL
          ORDER BY "id" FOR NO KEY UPDATE
        `;
        if (lockedChannels.length !== normalized.channelIds.length)
          throw new NotFoundException(
            'One or more Telegram channels are unavailable',
          );
        await this.requireIcons(tx, workspaceId, iconIds);
        // A competing command may have created the group while we waited.
        const existingGroups = await this.dispatcher.loadGroups(
          tx,
          workspaceId,
          normalized.channelIds,
        );
        const [clock] = await tx.$queryRaw<{ acceptedAt: Date }[]>`
        SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS "acceptedAt"
      `;
        const batchId = randomUUID();
        await tx.telegramPostBatch.create({
          data: {
            id: batchId,
            workspaceId,
            createdByMemberId: membership.id,
            sourceWorkflowId: null,
            title: normalized.title,
            channelIds: normalized.channelIds,
            defaultDeleteAfterHours: normalized.defaultDeleteAfterHours,
            posts: { create: posts },
          },
          select: { id: true },
        });
        await this.dispatcher.materialize(
          tx,
          {
            workspaceId,
            memberId: membership.id,
            batchId,
            expectedVersion: 0,
          },
          { ...prepared, channels: lockedChannels, existingGroups },
          clock.acceptedAt,
        );
        // A large valid materialization can still consume the remaining
        // booking window. Reject and roll back the whole batch rather than
        // accepting a schedule after its deadline or rewriting its instant.
        const earliestScheduled = prepared.deliveries.reduce<number | null>(
          (earliest, delivery) =>
            delivery.action === 'SCHEDULE'
              ? Math.min(
                  earliest ?? Number.POSITIVE_INFINITY,
                  delivery.scheduledAt.getTime(),
                )
              : earliest,
          null,
        );
        if (earliestScheduled !== null) {
          const [finalClock] = await tx.$queryRaw<{ now: Date }[]>`
            SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now
          `;
          if (earliestScheduled <= finalClock.now.getTime())
            throw postBatchInvalid(
              'Scheduled publication times must be in the future',
            );
        }
        const stored = await tx.telegramPostBatchDispatchReceipt.create({
          data: {
            ...scope,
            batchId,
            requestFingerprint: normalized.fingerprint,
            queuedDeliveries: prepared.deliveries.length,
            acceptedAt: clock.acceptedAt,
          },
          select: receiptSelect,
        });
        return receipt(stored);
      },
      { timeout: 30_000 },
    );
    notifyScheduledTaskDueWorkChanged('telegram.post_batches.lifecycle');
    return accepted;
  }

  async history(userId: string): Promise<TelegramPostBatchDispatchReceipt[]> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const rows = await this.prisma.telegramPostBatchDispatchReceipt.findMany({
      where: { workspaceId, actorUserId: userId },
      select: receiptSelect,
      orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    return rows.map(receipt);
  }

  async detail(
    userId: string,
    id: string,
  ): Promise<TelegramPostBatchDispatchReceipt> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const row = await this.prisma.telegramPostBatchDispatchReceipt.findFirst({
      where: { id, workspaceId, actorUserId: userId },
      select: receiptSelect,
    });
    if (!row)
      throw new NotFoundException('Publication batch receipt not found');
    return receipt(row);
  }

  private previous(db: Prisma.TransactionClient, scope: CommandScope) {
    return db.telegramPostBatchDispatchReceipt.findFirst({
      where: scope,
      select: { ...receiptSelect, requestFingerprint: true },
    });
  }

  private async requireIcons(
    db: Prisma.TransactionClient,
    workspaceId: string,
    ids: string[],
  ) {
    if (!ids.length) return;
    const count = await db.icon.count({
      where: { id: { in: ids }, OR: [{ workspaceId }, { workspaceId: null }] },
    });
    if (count !== ids.length)
      throw postBatchInvalid('One or more icons are unavailable');
  }
}
