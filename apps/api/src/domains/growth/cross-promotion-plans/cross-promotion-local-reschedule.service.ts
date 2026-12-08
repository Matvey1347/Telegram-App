import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type CrossPromotionLocalRescheduleReceipt as ReceiptRow,
} from '@prisma/client';
import type {
  CrossPromotionLocalRescheduleCommand,
  CrossPromotionLocalRescheduleReceipt,
} from '@telegram-system/shared';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { wakeAfterDurableAdmission } from '../../../common/wake-after-durable-admission';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { notifyManagedPostSchedulePersisted } from '../../telegram/telegram-channels/managed-post-publication-wake';
import {
  readTelegramImportClock,
  telegramImportPruneBefore,
  validateTelegramImportCommand,
} from '../../telegram/telegram-channels/telegram-import-operation-time';
import { parseRescheduleInstant } from '../../telegram/telegram-channels/telegram-local-reschedule.service';
import {
  localManagedPostScheduleError,
  persistLocalManagedPostScheduleInTransaction,
} from '../../telegram/telegram-channels/telegram-managed-post-schedule-admission';
import { requireNotActiveDirectManagedPosts } from '../../telegram/telegram-channels/telegram-managed-post-ownership';
import { assertLegacyDirectSchedulingAllowed } from './cross-promotion-direct-stage.store';
import { stableCrossPromotionJson } from './cross-promotion-json';
import { firstLifecycleAt } from './cross-promotion-plan-input';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { prepareLocalPromotionSchedule } from './cross-promotion-local-reschedule-input';

const transactionTimeoutMs = 1500;

function receipt(row: ReceiptRow): CrossPromotionLocalRescheduleReceipt {
  return {
    id: row.id,
    planId: row.planId,
    clientCommandId: row.clientCommandId,
    expectedPlanRevision: row.expectedPlanRevision.toISOString(),
    resultPlanRevision: row.resultPlanRevision.toISOString(),
    status: 'SUCCESS',
    acceptedAt: row.acceptedAt.toISOString(),
    updatedAt: row.acceptedAt.toISOString(),
    changes: row.changes as CrossPromotionLocalRescheduleReceipt['changes'],
    results: row.results as CrossPromotionLocalRescheduleReceipt['results'],
  };
}

@Injectable()
export class CrossPromotionLocalRescheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly readService: CrossPromotionPlanReadService,
  ) {}

  async admit(
    actorUserId: string,
    planId: string,
    command: CrossPromotionLocalRescheduleCommand,
  ) {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    const clientCommandId = command.clientCommandId.toLowerCase();
    const expectedPlanRevision = parseRescheduleInstant(
      command.expectedPlanRevision,
    );
    if (!command.changes.length || command.changes.length > 100)
      throw new BadRequestException(
        'Choose between 1 and 100 publication placements.',
      );
    const changes = command.changes
      .map((change) => ({
        ...change,
        publicationId: change.publicationId ?? null,
      }))
      .sort((left, right) => left.postId.localeCompare(right.postId));
    for (const change of changes) {
      parseRescheduleInstant(change.originalScheduledAt);
      parseRescheduleInstant(change.scheduledAt);
      parseRescheduleInstant(change.expectedRevision);
    }
    const requestHash = createHash('sha256')
      .update(
        stableCrossPromotionJson({
          planId,
          expectedPlanRevision: command.expectedPlanRevision,
          changes,
        }),
      )
      .digest('hex');
    const scope = { workspaceId, actorUserId, clientCommandId };
    const wake = () => {
      notifyManagedPostSchedulePersisted(
        undefined,
        new Date(
          Math.min(...changes.map((change) => Date.parse(change.scheduledAt))),
        ),
      );
      notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    };
    const saved = await wakeAfterDurableAdmission(
      () =>
        this.prisma
          .$transaction(
            async (tx) => {
              await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
              await acquirePostgresTransactionLock(
                tx,
                `promotion-local-reschedule:${JSON.stringify([workspaceId, actorUserId, clientCommandId])}`,
              );
              const members = await tx.$queryRaw<
                { id: string }[]
              >`SELECT id FROM "WorkspaceMember" WHERE "workspaceId"=${workspaceId} AND "userId"=${actorUserId} FOR SHARE NOWAIT`;
              if (!members.length)
                throw new ForbiddenException(
                  'Access denied for this workspace.',
                );
              const existing =
                await tx.crossPromotionLocalRescheduleReceipt.findUnique({
                  where: { workspaceId_actorUserId_clientCommandId: scope },
                });
              if (existing) {
                if (existing.requestHash !== requestHash)
                  throw new ConflictException(
                    'This command already identifies a different reschedule.',
                  );
                return existing;
              }
              const now = await readTelegramImportClock(tx);
              validateTelegramImportCommand(
                clientCommandId,
                now,
                'TELEGRAM_LOCAL_RESCHEDULE',
              );
              const locked = await tx.$queryRaw<
                { id: string }[]
              >`SELECT id FROM "CrossPromotionPlan" WHERE id=${planId} AND "workspaceId"=${workspaceId} FOR UPDATE NOWAIT`;
              if (!locked.length)
                throw new NotFoundException('Cross-promotion plan not found.');
              const row = await tx.crossPromotionPlan.findUniqueOrThrow({
                where: { id: planId },
              });
              if (
                !['SCHEDULED', 'ACTIVE'].includes(row.status) ||
                +row.updatedAt !== +expectedPlanRevision
              )
                throw new ConflictException(
                  'The original promotion has changed.',
                );
              await assertLegacyDirectSchedulingAllowed(
                tx,
                workspaceId,
                planId,
              );
              const next = prepareLocalPromotionSchedule(row, changes);
              if (
                changes.some(
                  (change) =>
                    Date.parse(change.originalScheduledAt) <=
                    +now + transactionTimeoutMs,
                )
              )
                throw new ConflictException(
                  'An original publication is too close to its delivery deadline.',
                );
              const postIds = changes.map((change) => change.postId);
              await requireNotActiveDirectManagedPosts(tx, {
                workspaceId,
                postIds,
              });
              const posts = await tx.telegramManagedPost.findMany({
                where: {
                  workspaceId,
                  id: { in: postIds },
                  status: 'SCHEDULED',
                  scheduleMode: 'LOCAL',
                  sourceType: 'BOT',
                  sourceId: { not: null },
                  origin: 'SYSTEM',
                  telegramRemoteStatus: 'NONE',
                  publishedAt: null,
                  deliveryClaimOwner: null,
                  deliveryClaimExpiresAt: null,
                  nativeScheduleLineageRequired: false,
                  telegramScheduledMessageIds: { isEmpty: true },
                  telegramMessageIds: { isEmpty: true },
                  sendOperations: { none: {} },
                  postBatchDelivery: { is: null },
                  mutualPromotionDelivery: { is: null },
                  adSalePlacements: { none: {} },
                  telegramChannel: { isActive: true, archivedAt: null },
                },
              });
              const postsById = new Map(posts.map((post) => [post.id, post]));
              const other = await tx.crossPromotionPlan.findFirst({
                where: {
                  workspaceId,
                  id: { not: planId },
                  OR: postIds.map((postId) => ({
                    placementPostIds: {
                      array_contains: [{ managedPostId: postId }],
                    },
                  })),
                },
                select: { id: true },
              });
              if (other)
                throw new ConflictException(
                  'A publication is linked to another promotion.',
                );
              const results: CrossPromotionLocalRescheduleReceipt['results'] =
                [];
              for (const change of changes) {
                const post = postsById.get(change.postId);
                const oldTime = parseRescheduleInstant(
                  change.originalScheduledAt,
                );
                const newTime = parseRescheduleInstant(change.scheduledAt);
                if (
                  !post?.sourceId ||
                  post.telegramChannelId !== change.channelId ||
                  +post.updatedAt !==
                    +parseRescheduleInstant(change.expectedRevision) ||
                  !post.scheduledAt ||
                  +post.scheduledAt !== +oldTime ||
                  oldTime <= now ||
                  newTime <= now
                )
                  throw new ConflictException(
                    'The original LOCAL publication schedule has changed.',
                  );
                const updated =
                  await persistLocalManagedPostScheduleInTransaction(
                    tx,
                    post,
                    newTime,
                    { sourceId: post.sourceId, sourceType: 'BOT' },
                    undefined,
                    undefined,
                    null,
                  );
                results.push({
                  ...change,
                  resultRevision: updated.updatedAt.toISOString(),
                  sourceId: post.sourceId,
                });
              }
              const finished = await readTelegramImportClock(tx);
              if (
                changes.some(
                  (change) =>
                    parseRescheduleInstant(change.scheduledAt) <= finished ||
                    parseRescheduleInstant(change.originalScheduledAt) <=
                      finished,
                )
              )
                throw new ConflictException(
                  'A publication deadline elapsed before the schedule was saved.',
                );
              const resultPlanRevision = new Date(
                Math.max(+finished, +row.updatedAt + 1),
              );
              await tx.crossPromotionPlan.update({
                where: {
                  id: planId,
                  workspaceId,
                  updatedAt: expectedPlanRevision,
                },
                data: {
                  publicationPost: next.publicationPost,
                  scheduledAt: new Date(next.scheduledAt),
                  trackingEndsAt: next.trackingEndsAt
                    ? new Date(next.trackingEndsAt)
                    : null,
                  nextDueAt: firstLifecycleAt(next),
                  updatedAt: resultPlanRevision,
                },
              });
              const accepted =
                await tx.crossPromotionLocalRescheduleReceipt.create({
                  data: {
                    ...scope,
                    planId,
                    requestHash,
                    expectedPlanRevision,
                    resultPlanRevision,
                    changes,
                    results,
                    acceptedAt: finished,
                  },
                });
              const expired =
                await tx.crossPromotionLocalRescheduleReceipt.findMany({
                  where: {
                    workspaceId,
                    actorUserId,
                    acceptedAt: { lt: telegramImportPruneBefore(finished) },
                  },
                  select: { id: true },
                  orderBy: { acceptedAt: 'asc' },
                  take: 100,
                });
              if (expired.length)
                await tx.crossPromotionLocalRescheduleReceipt.deleteMany({
                  where: { id: { in: expired.map((row) => row.id) } },
                });
              return accepted;
            },
            { timeout: transactionTimeoutMs },
          )
          .catch((error) => {
            if (error instanceof Prisma.PrismaClientKnownRequestError) {
              const adapter = error.meta?.driverAdapterError as
                | { cause?: { originalCode?: string } }
                | undefined;
              if (
                error.code === 'P2010' &&
                (error.meta?.code === '55P03' ||
                  adapter?.cause?.originalCode === '55P03')
              )
                throw new ConflictException(
                  'Another promotion or publication change is being saved.',
                );
            }
            throw localManagedPostScheduleError(error, true);
          }),
      wake,
    );
    return receipt(saved);
  }

  async list(actorUserId: string, planId: string) {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    const rows =
      await this.prisma.crossPromotionLocalRescheduleReceipt.findMany({
        where: { workspaceId, actorUserId, planId },
        orderBy: { acceptedAt: 'desc' },
        take: 20,
      });
    return rows.map(receipt);
  }

  async currentPlan(actorUserId: string, planId: string) {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    const row = await this.prisma.crossPromotionPlan.findFirst({
      where: { id: planId, workspaceId },
    });
    if (!row) throw new NotFoundException('Cross-promotion plan not found.');
    return this.readService.shape(workspaceId, row);
  }

  async detail(actorUserId: string, planId: string, commandId: string) {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    const row =
      await this.prisma.crossPromotionLocalRescheduleReceipt.findFirst({
        where: {
          workspaceId,
          actorUserId,
          planId,
          ...(isUUID(commandId)
            ? { id: commandId }
            : { clientCommandId: commandId.toLowerCase() }),
        },
      });
    if (!row)
      throw new NotFoundException('Promotion reschedule receipt not found.');
    return receipt(row);
  }
}
