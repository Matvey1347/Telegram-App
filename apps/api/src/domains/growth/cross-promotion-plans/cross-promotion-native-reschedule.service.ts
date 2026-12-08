import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CrossPromotionNativeRescheduleOperation as Header,
  Prisma,
  TelegramManagedPostNativeRescheduleOperation as Stage,
} from '@prisma/client';
import type {
  CrossPromotionRescheduleCommand,
  CrossPromotionNativeRescheduleOperation,
  CrossPromotionLocalRescheduleReceipt,
  CrossPromotionRescheduleChange,
} from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { wakeAfterDurableAdmission } from '../../../common/wake-after-durable-admission';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import {
  readTelegramImportClock,
  telegramImportPruneBefore,
  validateTelegramImportCommand,
} from '../../telegram/telegram-channels/telegram-import-operation-time';
import { parseRescheduleInstant } from '../../telegram/telegram-channels/telegram-local-reschedule.service';
import { TelegramNativeRescheduleService } from '../../telegram/telegram-channels/telegram-native-reschedule.service';
import {
  NATIVE_RESCHEDULE_UNRESOLVED,
  nativeRescheduleOperation,
} from '../../telegram/telegram-channels/telegram-native-reschedule-store';
import { assertLegacyDirectSchedulingAllowed } from './cross-promotion-direct-stage.store';
import { stableCrossPromotionJson } from './cross-promotion-json';
import {
  legacyPublicationId,
  prepareLocalPromotionSchedule,
} from './cross-promotion-local-reschedule-input';

import { applyPromotionLocalSchedule } from './cross-promotion-local-reschedule-effect';
import { notifyManagedPostSchedulePersisted } from '../../telegram/telegram-channels/managed-post-publication-wake';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';

const groupTimeoutMs = 10000;
function localResults(header: Header) {
  return header.localResults as CrossPromotionLocalRescheduleReceipt['results'];
}
function groupReceipt(
  header: Header,
  stages: Stage[],
): CrossPromotionNativeRescheduleOperation {
  return {
    ...summarize(header, stages),
    changes: header.changes as CrossPromotionRescheduleChange[],
    localResults: localResults(header),
    ...(header.localResultPlanRevision && {
      localResultPlanRevision: header.localResultPlanRevision.toISOString(),
    }),
    items: [...stages]
      .sort((a, b) => a.postId.localeCompare(b.postId))
      .map(nativeRescheduleOperation),
  };
}

const summaryStageSelect = {
  status: true,
  updatedAt: true,
  attempts: true,
} as const;
type SummaryStage = Pick<Stage, 'status' | 'updatedAt' | 'attempts'>;

function summarize(
  header: Header,
  stages: SummaryStage[],
): CrossPromotionNativeRescheduleOperation {
  const localCount = localResults(header).length;
  const total = stages.length + localCount;
  const succeeded =
    localCount + stages.filter((stage) => stage.status === 'SUCCESS').length;
  const status = stages.some((stage) => stage.status === 'RUNNING')
    ? 'RUNNING'
    : stages.some((stage) => stage.status === 'PENDING')
      ? 'PENDING'
      : stages.some((stage) => stage.status === 'UNKNOWN')
        ? 'UNKNOWN'
        : total && succeeded === total
          ? 'SUCCESS'
          : succeeded
            ? 'PARTIAL'
            : stages.length &&
                stages.every((stage) => stage.status === 'CANCELLED')
              ? 'CANCELLED'
              : 'FAILED';
  return {
    id: header.id,
    planId: header.planId,
    clientCommandId: header.clientCommandId,
    expectedPlanRevision: header.expectedPlanRevision.toISOString(),
    status,
    acceptedAt: header.acceptedAt.toISOString(),
    updatedAt: new Date(
      Math.max(
        +header.acceptedAt,
        +(header.localResultPlanRevision ?? header.acceptedAt),
        ...stages.map((stage) => +stage.updatedAt),
      ),
    ).toISOString(),
    total,
    succeeded,
    canCancel: stages.some(
      (stage) => stage.status === 'PENDING' && stage.attempts === 0,
    ),
  };
}

@Injectable()
export class CrossPromotionNativeRescheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly native: TelegramNativeRescheduleService,
  ) {}

  async admit(
    actorUserId: string,
    planId: string,
    command: CrossPromotionRescheduleCommand,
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
      .sort((a, b) => a.postId.localeCompare(b.postId));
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
    let localWakeAt: Date | undefined;
    const setLocalWake = (results: CrossPromotionRescheduleChange[]) => {
      if (results.length)
        localWakeAt = new Date(
          Math.min(...results.map((result) => Date.parse(result.scheduledAt))),
        );
    };
    const accepted = await wakeAfterDurableAdmission(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
            await acquirePostgresTransactionLock(
              tx,
              `promotion-native-reschedule:${JSON.stringify([workspaceId, actorUserId, clientCommandId])}`,
            );
            const members = await tx.$queryRaw<
              { id: string }[]
            >`SELECT id FROM "WorkspaceMember" WHERE "workspaceId"=${workspaceId} AND "userId"=${actorUserId} FOR SHARE NOWAIT`;
            if (!members.length)
              throw new ForbiddenException('Access denied for this workspace.');
            const previous =
              await tx.crossPromotionNativeRescheduleOperation.findUnique({
                where: {
                  workspaceId_actorUserId_clientCommandId: {
                    workspaceId,
                    actorUserId,
                    clientCommandId,
                  },
                },
                include: { stages: true },
              });
            if (previous) {
              if (previous.requestHash !== requestHash)
                throw new ConflictException(
                  'This command already belongs to a different promotion reschedule.',
                );
              setLocalWake(localResults(previous));
              return previous;
            }
            const now = await readTelegramImportClock(tx);
            validateTelegramImportCommand(
              clientCommandId,
              now,
              'TELEGRAM_NATIVE_RESCHEDULE',
            );
            const locked = await tx.$queryRaw<
              { id: string }[]
            >`SELECT id FROM "CrossPromotionPlan" WHERE id=${planId} AND "workspaceId"=${workspaceId} FOR UPDATE NOWAIT`;
            if (!locked.length)
              throw new NotFoundException('Cross-promotion plan not found.');
            const plan = await tx.crossPromotionPlan.findUniqueOrThrow({
              where: { id: planId },
            });
            if (
              !['SCHEDULED', 'ACTIVE'].includes(plan.status) ||
              +plan.updatedAt !== +expectedPlanRevision
            )
              throw new ConflictException(
                'The original promotion has changed.',
              );
            await assertLegacyDirectSchedulingAllowed(tx, workspaceId, planId);
            prepareLocalPromotionSchedule(plan, changes);
            const other = await tx.crossPromotionPlan.findFirst({
              where: {
                workspaceId,
                id: { not: planId },
                OR: changes.map((change) => ({
                  placementPostIds: {
                    array_contains: [{ managedPostId: change.postId }],
                  },
                })),
              },
              select: { id: true },
            });
            if (other)
              throw new ConflictException(
                'A publication is linked to another promotion.',
              );
            const modes = await tx.telegramManagedPost.findMany({
              where: {
                workspaceId,
                id: { in: changes.map((change) => change.postId) },
              },
              select: { id: true, scheduleMode: true },
            });
            const modeById = new Map(
              modes.map((post) => [post.id, post.scheduleMode]),
            );
            const localChanges = changes.filter(
              (change) => modeById.get(change.postId) === 'LOCAL',
            );
            const nativeChanges = changes.filter(
              (change) => modeById.get(change.postId) === 'TELEGRAM_NATIVE',
            );
            if (
              !nativeChanges.length ||
              nativeChanges.length + localChanges.length !== changes.length
            )
              throw new ConflictException(
                'The original publication scheduling modes changed.',
              );
            const header =
              await tx.crossPromotionNativeRescheduleOperation.create({
                data: {
                  workspaceId,
                  actorUserId,
                  planId,
                  clientCommandId,
                  requestHash,
                  expectedPlanRevision,
                  changes,
                  acceptedAt: now,
                },
              });
            const stages: Stage[] = [];
            const ordered = [...nativeChanges].sort(
              (a, b) =>
                Math.min(
                  Date.parse(a.originalScheduledAt),
                  Date.parse(a.scheduledAt),
                ) -
                Math.min(
                  Date.parse(b.originalScheduledAt),
                  Date.parse(b.scheduledAt),
                ),
            );
            for (const change of ordered) {
              stages.push(
                await this.native.admitInTransaction(
                  tx,
                  {
                    workspaceId,
                    actorUserId,
                    channelId: change.channelId,
                    postId: change.postId,
                  },
                  {
                    clientCommandId: `${clientCommandId.slice(0, 13)}:${randomUUID()}`,
                    originalScheduledAt: change.originalScheduledAt,
                    scheduledAt: change.scheduledAt,
                    expectedRevision: change.expectedRevision,
                  },
                  {
                    vpOperationId: header.id,
                    vpPublicationId:
                      change.publicationId ?? legacyPublicationId,
                  },
                ),
              );
            }
            const expired =
              await tx.crossPromotionNativeRescheduleOperation.findMany({
                where: {
                  workspaceId,
                  actorUserId,
                  acceptedAt: { lt: telegramImportPruneBefore(now) },
                  stages: {
                    none: { status: { in: [...NATIVE_RESCHEDULE_UNRESOLVED] } },
                  },
                },
                select: { id: true },
                orderBy: { acceptedAt: 'asc' },
                take: 20,
              });
            if (expired.length)
              await tx.crossPromotionNativeRescheduleOperation.deleteMany({
                where: { id: { in: expired.map((row) => row.id) } },
              });
            if (localChanges.length) {
              const local = await applyPromotionLocalSchedule(
                tx,
                plan,
                localChanges,
                await readTelegramImportClock(tx),
                groupTimeoutMs,
              );
              const saved =
                await tx.crossPromotionNativeRescheduleOperation.update({
                  where: { id: header.id },
                  data: {
                    localResults: local.results,
                    localResultPlanRevision: local.resultPlanRevision,
                  },
                });
              setLocalWake(local.results);
              return { ...saved, stages };
            }
            return { ...header, stages };
          },
          { timeout: groupTimeoutMs },
        ),
      () => {
        this.native.wake();
        if (localWakeAt) {
          notifyManagedPostSchedulePersisted(undefined, localWakeAt);
          notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
        }
      },
    );
    return groupReceipt(accepted, accepted.stages);
  }

  private async scope(actorUserId: string, planId: string) {
    return {
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(actorUserId),
      actorUserId,
      planId,
    };
  }

  async list(actorUserId: string, planId: string) {
    const scope = await this.scope(actorUserId, planId);
    const active =
      await this.prisma.crossPromotionNativeRescheduleOperation.findMany({
        where: {
          ...scope,
          stages: {
            some: { status: { in: [...NATIVE_RESCHEDULE_UNRESOLVED] } },
          },
        },
        include: { stages: { select: summaryStageSelect } },
        orderBy: { acceptedAt: 'desc' },
        take: 20,
      });
    const history =
      active.length < 20
        ? await this.prisma.crossPromotionNativeRescheduleOperation.findMany({
            where: { ...scope, id: { notIn: active.map((row) => row.id) } },
            include: { stages: { select: summaryStageSelect } },
            orderBy: { acceptedAt: 'desc' },
            take: 20 - active.length,
          })
        : [];
    return [...active, ...history].map((row) => summarize(row, row.stages));
  }

  private async load(
    tx: Prisma.TransactionClient,
    scope: Awaited<ReturnType<CrossPromotionNativeRescheduleService['scope']>>,
    operationId: string,
  ) {
    const header = await tx.crossPromotionNativeRescheduleOperation.findFirst({
      where: { ...scope, id: operationId },
      include: { stages: { orderBy: { postId: 'asc' } } },
    });
    if (!header)
      throw new NotFoundException('Promotion reschedule operation not found.');
    return header;
  }

  async detail(actorUserId: string, planId: string, operationId: string) {
    const header = await this.load(
      this.prisma,
      await this.scope(actorUserId, planId),
      operationId,
    );
    return groupReceipt(header, header.stages);
  }

  async cancel(actorUserId: string, planId: string, operationId: string) {
    const scope = await this.scope(actorUserId, planId);
    const header = await this.prisma.$transaction(async (tx) => {
      await this.load(tx, scope, operationId);
      const now = await readTelegramImportClock(tx);
      await tx.telegramManagedPostNativeRescheduleOperation.updateMany({
        where: {
          workspaceId: scope.workspaceId,
          actorUserId,
          vpOperationId: operationId,
          status: 'PENDING',
          attempts: 0,
        },
        data: {
          status: 'CANCELLED',
          dueAt: null,
          claimToken: null,
          updatedAt: now,
        },
      });
      return this.load(tx, scope, operationId);
    });
    this.native.wake();
    return groupReceipt(header, header.stages);
  }
}
