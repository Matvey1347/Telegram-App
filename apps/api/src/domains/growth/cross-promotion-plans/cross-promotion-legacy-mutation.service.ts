import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { readTelegramImportClock } from '../../telegram/telegram-channels/telegram-import-operation-time';
import { assertNoPendingLifecycleDeletion } from './cross-promotion-lifecycle-deletion-fence';
import { assertLegacyDirectSchedulingAllowed } from './cross-promotion-direct-stage.store';
import { stableCrossPromotionJson } from './cross-promotion-json';
import { legacyPromotionMutationContext } from './cross-promotion-legacy-mutation-context';

export type LegacyPromotionMutationKind =
  | 'RESUME'
  | 'REMOVE'
  | 'REPLACE_SCHEDULE'
  | 'REPLACE_PUBLISH_NOW'
  | 'UPDATE_PUBLICATION'
  | 'UPDATE_CHANNEL_SCHEDULE'
  | 'REPLACE_CHANNEL_SCHEDULE'
  | 'REPLACE_PUBLICATION_NOW';

@Injectable()
export class CrossPromotionLegacyMutationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
  ) {}

  async run<T>(
    actorUserId: string,
    planId: string,
    kind: LegacyPromotionMutationKind,
    payload: object,
    action: () => Promise<T>,
  ): Promise<T> {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    const frozenPayload = JSON.parse(
      JSON.stringify(payload),
    ) as Prisma.InputJsonValue;
    const requestHash = createHash('sha256')
      .update(stableCrossPromotionJson({ kind, payload: frozenPayload }))
      .digest('hex');
    const claim = await this.prisma
      .$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout='100ms'`;
        const member = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "WorkspaceMember" WHERE "workspaceId"=${workspaceId} AND "userId"=${actorUserId} FOR SHARE NOWAIT`;
        if (!member.length)
          throw new ForbiddenException('Access denied for this workspace.');
        const locked = await tx.$queryRaw<
          { updatedAt: Date; status: string }[]
        >`SELECT "updatedAt", status FROM "CrossPromotionPlan" WHERE id=${planId} AND "workspaceId"=${workspaceId} FOR UPDATE NOWAIT`;
        if (!locked.length)
          throw new NotFoundException('Cross-promotion plan not found.');
        if (
          kind !== 'REMOVE' &&
          kind !== 'UPDATE_PUBLICATION' &&
          !['DRAFT', 'SCHEDULED', 'ACTIVE'].includes(locked[0].status)
        )
          throw new ConflictException(
            'The promotion cannot be rescheduled in its current state.',
          );
        if (locked[0].status === 'RESCHEDULING')
          throw new ConflictException(
            'A previous promotion reschedule requires reconciliation.',
          );
        await assertLegacyDirectSchedulingAllowed(
          tx,
          workspaceId,
          planId,
          kind === 'RESUME' ? 'resume' : 'change',
        );
        await assertNoPendingLifecycleDeletion(tx, { workspaceId, planId });
        const now = await readTelegramImportClock(tx);
        const expired = await tx.crossPromotionLegacyMutation.findMany({
          where: {
            workspaceId,
            actorUserId,
            status: { in: ['SUCCESS', 'FAILED', 'CANCELLED'] },
            createdAt: { lt: new Date(+now - 30 * 86400_000) },
          },
          select: { id: true },
          orderBy: { createdAt: 'asc' },
          take: 100,
        });
        if (expired.length)
          await tx.crossPromotionLegacyMutation.deleteMany({
            where: { id: { in: expired.map((row) => row.id) } },
          });
        return tx.crossPromotionLegacyMutation.create({
          data: {
            workspaceId,
            actorUserId,
            planId,
            kind,
            requestHash,
            payload: frozenPayload,
            expectedPlanRevision: locked[0].updatedAt,
            createdAt: now,
          },
        });
      })
      .catch((error) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          const adapter = error.meta?.driverAdapterError as
            | { cause?: { originalCode?: string } }
            | undefined;
          if (
            error.code === 'P2002' ||
            (error.code === 'P2010' &&
              (error.meta?.code === '55P03' ||
                adapter?.cause?.originalCode === '55P03'))
          )
            throw new ConflictException(
              'Another promotion change is awaiting confirmation.',
            );
        }
        throw error;
      });
    let marked = false;
    const markEffect = async () => {
      await this.prisma.$transaction(async (tx) => {
        const result = marked
          ? { count: 0 }
          : await tx.crossPromotionLegacyMutation.updateMany({
              where: {
                id: claim.id,
                workspaceId,
                planId,
                status: 'RUNNING',
                effectStartedAt: null,
              },
              data: { effectStartedAt: await readTelegramImportClock(tx) },
            });
        if (
          !result.count &&
          !(await tx.crossPromotionLegacyMutation.findFirst({
            where: {
              id: claim.id,
              workspaceId,
              planId,
              status: 'RUNNING',
              effectStartedAt: { not: null },
            },
            select: { id: true },
          }))
        )
          throw new ConflictException(
            'Promotion mutation admission is no longer live.',
          );
      });
      marked = true;
    };
    try {
      const result = await legacyPromotionMutationContext.run(
        { id: claim.id, workspaceId, planId, markEffect },
        action,
      );
      await this.prisma.$transaction(async (tx) => {
        await tx.crossPromotionLegacyMutation.updateMany({
          where: { id: claim.id, status: 'RUNNING' },
          data: {
            status: 'SUCCESS',
            finishedAt: await readTelegramImportClock(tx),
          },
        });
      });
      return result;
    } catch (error) {
      await this.prisma
        .$transaction(async (tx) => {
          const current = await tx.crossPromotionLegacyMutation.findFirst({
            where: { id: claim.id, status: 'RUNNING' },
            select: { effectStartedAt: true },
          });
          if (current)
            await tx.crossPromotionLegacyMutation.updateMany({
              where: { id: claim.id, status: 'RUNNING' },
              data: {
                status: current.effectStartedAt ? 'UNKNOWN' : 'FAILED',
                finishedAt: await readTelegramImportClock(tx),
              },
            });
        })
        .catch(() => undefined);
      throw error;
    }
  }
  async history(actorUserId: string, planId: string) {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    return this.prisma.crossPromotionLegacyMutation.findMany({
      where: { workspaceId, actorUserId, planId },
      select: {
        id: true,
        kind: true,
        status: true,
        effectStartedAt: true,
        createdAt: true,
        finishedAt: true,
        expectedPlanRevision: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }
  async cancel(actorUserId: string, planId: string, id: string) {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    const scope = { id, workspaceId, actorUserId, planId };
    return this.prisma.$transaction(async (tx) => {
      await tx.crossPromotionLegacyMutation.updateMany({
        where: { ...scope, status: 'RUNNING', effectStartedAt: null },
        data: {
          status: 'CANCELLED',
          finishedAt: await readTelegramImportClock(tx),
        },
      });
      const row = await tx.crossPromotionLegacyMutation.findFirst({
        where: scope,
        select: { id: true, status: true, effectStartedAt: true },
      });
      if (!row) throw new NotFoundException('Promotion mutation not found.');
      return row;
    });
  }
}
