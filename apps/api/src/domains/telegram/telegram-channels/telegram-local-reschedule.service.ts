import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  Prisma,
  TelegramManagedPostLocalRescheduleReceipt,
} from '@prisma/client';
import type {
  TelegramLocalRescheduleCommand,
  TelegramLocalRescheduleReceipt,
} from '@telegram-system/shared';
import { wakeAfterDurableAdmission } from '../../../common/wake-after-durable-admission';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { notifyManagedPostSchedulePersisted } from './managed-post-publication-wake';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import {
  readTelegramImportClock,
  telegramImportPruneBefore,
  validateTelegramImportCommand,
} from './telegram-import-operation-time';
import {
  requireNotActiveDirectManagedPosts,
  requireUnrelatedPromotionPost,
} from './telegram-managed-post-ownership';
import { ordinaryScheduledPostWhere } from './telegram-managed-post-rescheduler-repair';
import {
  localManagedPostScheduleError,
  persistLocalManagedPostScheduleInTransaction,
} from './telegram-managed-post-schedule-admission';

type Target = {
  workspaceId: string;
  actorUserId: string;
  channelId: string;
  postId: string;
};

export function parseRescheduleInstant(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value)
    throw new BadRequestException(
      'Rescheduling requires a UTC instant with millisecond precision.',
    );
  return date;
}

function receipt(
  row: TelegramManagedPostLocalRescheduleReceipt,
): TelegramLocalRescheduleReceipt {
  return {
    id: row.id,
    postId: row.postId,
    channelId: row.channelId,
    clientCommandId: row.clientCommandId,
    originalScheduledAt: row.originalScheduledAt.toISOString(),
    scheduledAt: row.scheduledAt.toISOString(),
    expectedRevision: row.expectedRevision.toISOString(),
    resultRevision: row.resultRevision.toISOString(),
    acceptedAt: row.acceptedAt.toISOString(),
  };
}

@Injectable()
export class TelegramLocalRescheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: TelegramChannelsSupportService,
  ) {}

  async admit(
    actorUserId: string,
    channelId: string,
    postId: string,
    command: TelegramLocalRescheduleCommand,
  ) {
    const workspaceId = await this.support.workspace(actorUserId);
    const scope = { workspaceId, actorUserId };
    const target = { ...scope, channelId, postId };
    const clientCommandId = command.clientCommandId.toLowerCase();
    const scheduledAt = parseRescheduleInstant(command.scheduledAt);
    const originalScheduledAt = parseRescheduleInstant(
      command.originalScheduledAt,
    );
    const expectedRevision = parseRescheduleInstant(command.expectedRevision);
    if (+scheduledAt === +originalScheduledAt)
      throw new BadRequestException('Choose a different publication time.');
    const wake = () =>
      notifyManagedPostSchedulePersisted(undefined, scheduledAt);

    const saved = await wakeAfterDurableAdmission(
      () =>
        this.prisma
          .$transaction(async (tx) => {
            await acquirePostgresTransactionLock(
              tx,
              `telegram-local-reschedule:${JSON.stringify([workspaceId, actorUserId, clientCommandId])}`,
            );
            const members = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "WorkspaceMember"
          WHERE "workspaceId" = ${workspaceId} AND "userId" = ${actorUserId}
          FOR SHARE
        `;
            if (!members.length)
              throw new ForbiddenException('Access denied for this workspace.');
            const existing =
              await tx.telegramManagedPostLocalRescheduleReceipt.findUnique({
                where: {
                  workspaceId_actorUserId_clientCommandId: {
                    ...scope,
                    clientCommandId,
                  },
                },
              });
            if (existing) {
              if (
                existing.postId !== postId ||
                existing.channelId !== channelId ||
                +existing.scheduledAt !== +scheduledAt ||
                +existing.originalScheduledAt !== +originalScheduledAt ||
                +existing.expectedRevision !== +expectedRevision
              )
                throw new ConflictException(
                  'This command already identifies a different reschedule.',
                );
              return existing;
            }

            const acceptedAt = await readTelegramImportClock(tx);
            validateTelegramImportCommand(
              clientCommandId,
              acceptedAt,
              'TELEGRAM_LOCAL_RESCHEDULE',
            );
            if (scheduledAt <= acceptedAt)
              throw new BadRequestException(
                'Choose a future publication time.',
              );
            const post = await this.requireOriginalSchedule(
              tx,
              target,
              originalScheduledAt,
              expectedRevision,
            );
            const updated = await persistLocalManagedPostScheduleInTransaction(
              tx,
              post,
              scheduledAt,
              { sourceId: post.sourceId, sourceType: 'BOT' },
              undefined,
              undefined,
              null,
            );
            const result =
              await tx.telegramManagedPostLocalRescheduleReceipt.create({
                data: {
                  ...target,
                  clientCommandId,
                  originalScheduledAt,
                  scheduledAt,
                  expectedRevision,
                  resultRevision: updated.updatedAt,
                  acceptedAt,
                },
              });
            const expired =
              await tx.telegramManagedPostLocalRescheduleReceipt.findMany({
                where: {
                  ...scope,
                  acceptedAt: { lt: telegramImportPruneBefore(acceptedAt) },
                },
                select: { id: true },
                orderBy: { acceptedAt: 'asc' },
                take: 100,
              });
            if (expired.length)
              await tx.telegramManagedPostLocalRescheduleReceipt.deleteMany({
                where: { id: { in: expired.map(({ id }) => id) } },
              });
            return result;
          })
          .catch((error: unknown) => {
            throw localManagedPostScheduleError(error, true);
          }),
      wake,
    );
    this.support.invalidateTelegramChannelReadCache(actorUserId, workspaceId);
    return receipt(saved);
  }

  async detail(
    actorUserId: string,
    channelId: string,
    postId: string,
    clientCommandId: string,
  ) {
    const workspaceId = await this.support.workspace(actorUserId);
    const row =
      await this.prisma.telegramManagedPostLocalRescheduleReceipt.findFirst({
        where: {
          workspaceId,
          actorUserId,
          channelId,
          postId,
          clientCommandId: clientCommandId.toLowerCase(),
        },
      });
    if (!row) throw new NotFoundException('Reschedule receipt not found.');
    return receipt(row);
  }

  private async requireOriginalSchedule(
    tx: Prisma.TransactionClient,
    { workspaceId, channelId, postId }: Target,
    scheduledAt: Date,
    expectedRevision: Date,
  ) {
    const candidate = await tx.telegramManagedPost.findFirst({
      where: {
        ...ordinaryScheduledPostWhere(workspaceId, channelId, [postId]),
        telegramChannel: { isActive: true, archivedAt: null },
        scheduledAt,
        updatedAt: expectedRevision,
        scheduleMode: 'LOCAL',
        sourceType: 'BOT',
        telegramRemoteStatus: 'NONE',
        origin: 'SYSTEM',
        remoteImportKey: null,
        publishedAt: null,
      },
    });
    if (!candidate?.sourceId)
      throw new ConflictException('The original LOCAL schedule has changed.');
    await requireUnrelatedPromotionPost(tx, workspaceId, postId);
    await requireNotActiveDirectManagedPosts(tx, {
      workspaceId,
      channelId,
      postIds: [postId],
    });
    return { ...candidate, sourceId: candidate.sourceId };
  }
}
