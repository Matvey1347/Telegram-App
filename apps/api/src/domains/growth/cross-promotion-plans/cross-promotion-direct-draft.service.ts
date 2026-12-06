import { ConflictException, Injectable } from '@nestjs/common';
import { WorkspaceService } from '../../../common/workspace.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { ManagedPostScheduleCheckpointConflict } from '../../telegram/telegram-channels/telegram-managed-post-schedule-admission';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import {
  assertDirectDraftPlacement,
  attachDirectDraftPlacement,
  finalizeDirectDraftSchedule,
} from './cross-promotion-draft-scheduling.store';
import type { CreateCrossPromotionPlanDto } from './dto';

@Injectable()
export class CrossPromotionDirectDraftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly readService: CrossPromotionPlanReadService,
  ) {}

  async forPlan(
    userId: string,
    planId: string,
    expected: CreateCrossPromotionPlanDto,
  ) {
    if (expected.kind !== 'DIRECT_MUTUAL') return null;
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const scope = { workspaceId, planId, expected };
    return {
      attach: (
        tx: Parameters<typeof attachDirectDraftPlacement>[0],
        placement: Parameters<typeof attachDirectDraftPlacement>[2],
      ) => attachDirectDraftPlacement(tx, scope, placement),
      beforeSchedule: async (
        tx: Parameters<typeof assertDirectDraftPlacement>[0],
        placement: Parameters<typeof assertDirectDraftPlacement>[2],
      ) => {
        try {
          await assertDirectDraftPlacement(tx, scope, placement);
        } catch (error) {
          if (!(error instanceof ConflictException)) throw error;
          throw new ManagedPostScheduleCheckpointConflict(error.message);
        }
      },
      finish: async (lastError: string | null) => {
        const row = await finalizeDirectDraftSchedule(
          this.prisma,
          scope,
          lastError,
        );
        notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
        return this.readService.shape(workspaceId, row);
      },
    };
  }
}
