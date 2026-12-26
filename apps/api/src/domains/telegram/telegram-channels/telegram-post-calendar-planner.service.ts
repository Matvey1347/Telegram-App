import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramManagedPostStatus,
  type TelegramPostPlannerFormat,
} from '@prisma/client';
import type {
  TelegramPostPlannerApplyResult,
  TelegramPostPlannerAssignment,
  TelegramPostPlannerPreviewResult,
} from '@telegram-system/shared';
import { automaticContentSlots } from './telegram-automatic-content-slots';
import { slotsOutsideAdTops } from './telegram-ad-tops';
import {
  noPlannerAssignments,
  recordPlannerAssignment,
  replacePlannedPosts,
  withReplacedPosts,
} from './telegram-post-calendar-planner-reroll';
import { randomUUID } from 'crypto';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { zonedDateTimeToUtc } from '../telegram-ad-sales/domain/timezone';
import {
  managedPostNotFound,
  postGroupNotFound,
  telegramChannelNotFound,
  telegramPostsBadRequest,
  telegramPostsNotFound,
} from './telegram-posts.errors';
import {
  CreatePostPlannerFormatDto,
  CreatePostPlannerSlotDto,
  PostPlannerApplyDto,
  PostPlannerPreviewDto,
  PostPlannerRerollDayDto,
  UpdatePostPlannerFormatDto,
  UpdatePostPlannerSlotDto,
  PostPlannerSlotBatchDto,
} from './dto';
import { TelegramManagedPostBulkService } from './telegram-managed-post-bulk.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import {
  loadEligibleTelegramPlannerPosts,
  type EligiblePlannerPost,
} from './telegram-post-calendar-planner-eligible-posts';
import {
  plannerDateKeyFromInput,
  plannerDateKeys,
  plannerWeekday,
  orderSlotsByFormatWeights,
  pickPlannerPostForSlot,
  plannerAssignment,
  plannerSlotConstraintScore,
  rotatePlannerItems,
  serializePlannerFormat,
  serializePlannerSlot,
} from './telegram-post-calendar-planner-utils';

type PlannerPost = EligiblePlannerPost;

@Injectable()
export class TelegramPostCalendarPlannerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly telegramManagedPostBulkService: TelegramManagedPostBulkService,
    private readonly telegramManagedPostPublicationService: TelegramManagedPostPublicationService,
  ) {}
  private async workspace(userId: string) {
    return this.workspaceService.resolveWorkspaceIdForUser(userId);
  }

  private async channelContext(userId: string, channelId: string) {
    const workspaceId = await this.workspace(userId);
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId, isActive: true },
      select: { id: true, workspaceId: true },
    });
    if (!channel) throw telegramChannelNotFound();
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { timezone: true },
    });
    return {
      workspaceId,
      timezone: workspace?.timezone ?? 'Europe/Warsaw',
    };
  }

  private assertTimezone(timezone: string) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format();
    } catch {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_INVALID_TIMEZONE',
        'Planner timezone is invalid',
      );
    }
  }

  async listFormats(userId: string, channelId: string) {
    const { workspaceId } = await this.channelContext(userId, channelId);
    const formats = await this.prisma.telegramPostPlannerFormat.findMany({
      where: { workspaceId, telegramChannelId: channelId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    return formats.map(serializePlannerFormat);
  }

  async createFormat(
    userId: string,
    channelId: string,
    dto: CreatePostPlannerFormatDto,
  ) {
    const { workspaceId } = await this.channelContext(userId, channelId);
    const name = dto.name.trim();
    if (!name)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_TITLE_REQUIRED',
        'Format name is required',
      );
    const created = await this.prisma.telegramPostPlannerFormat.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        name,
        description: dto.description?.trim() || null,
        icon: dto.icon?.trim() || null,
        position: dto.position ?? 0,
        isActive: dto.isActive ?? true,
      },
    });
    return serializePlannerFormat(created);
  }

  async updateFormat(
    userId: string,
    channelId: string,
    formatId: string,
    dto: UpdatePostPlannerFormatDto,
  ) {
    const { workspaceId } = await this.channelContext(userId, channelId);
    await this.requireFormat(workspaceId, channelId, formatId);
    if (dto.name !== undefined && !dto.name.trim()) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_TITLE_REQUIRED',
        'Format name is required',
      );
    }
    const updated = await this.prisma.telegramPostPlannerFormat.update({
      where: { id: formatId },
      data: {
        name: dto.name?.trim(),
        description:
          dto.description === undefined
            ? undefined
            : dto.description?.trim() || null,
        icon: dto.icon === undefined ? undefined : dto.icon?.trim() || null,
        position: dto.position,
        isActive: dto.isActive,
      },
    });
    return serializePlannerFormat(updated);
  }

  async deleteFormat(userId: string, channelId: string, formatId: string) {
    const { workspaceId } = await this.channelContext(userId, channelId);
    await this.requireFormat(workspaceId, channelId, formatId);
    const deleted = await this.prisma.$transaction(async (tx) => {
      await tx.telegramPostPlannerSlot.deleteMany({
        where: { workspaceId, telegramChannelId: channelId, formatId },
      });
      return tx.telegramPostPlannerFormat.delete({
        where: { id: formatId },
      });
    });
    return serializePlannerFormat(deleted);
  }

  async listSlots(userId: string, channelId: string) {
    const { workspaceId } = await this.channelContext(userId, channelId);
    const slots = await this.prisma.telegramPostPlannerSlot.findMany({
      where: { workspaceId, telegramChannelId: channelId },
      orderBy: [{ weekday: 'asc' }, { position: 'asc' }, { time: 'asc' }],
    });
    return slots.map(serializePlannerSlot);
  }

  async createSlot(
    userId: string,
    channelId: string,
    dto: CreatePostPlannerSlotDto,
  ) {
    const { workspaceId, timezone: workspaceTimezone } =
      await this.channelContext(userId, channelId);
    const timezone = dto.timezone?.trim() || workspaceTimezone;
    this.assertTimezone(timezone);
    const postGroupIds = await this.validatedPostGroupIds(
      workspaceId,
      channelId,
      dto.postGroupIds ?? [],
    );
    const formatId = await this.validatedFormatId(
      workspaceId,
      channelId,
      dto.formatId,
    );
    const created = await this.prisma.telegramPostPlannerSlot.create({
      data: {
        workspaceId,
        telegramChannelId: channelId,
        formatId,
        postGroupIds,
        weekday: dto.weekday,
        time: dto.time,
        timezone,
        position: dto.position ?? 0,
        isActive: dto.isActive ?? true,
      },
    });
    return serializePlannerSlot(created);
  }

  async updateSlot(
    userId: string,
    channelId: string,
    slotId: string,
    dto: UpdatePostPlannerSlotDto,
  ) {
    const { workspaceId } = await this.channelContext(userId, channelId);
    const existing = await this.prisma.telegramPostPlannerSlot.findFirst({
      where: { id: slotId, workspaceId, telegramChannelId: channelId },
    });
    if (!existing)
      throw telegramPostsNotFound(
        'TELEGRAM_POST_PLANNER_SLOT_NOT_FOUND',
        'Planner slot not found',
      );
    const timezone = dto.timezone?.trim();
    if (timezone) this.assertTimezone(timezone);
    const postGroupIds =
      dto.postGroupIds === undefined
        ? undefined
        : await this.validatedPostGroupIds(
            workspaceId,
            channelId,
            dto.postGroupIds,
          );
    const formatId =
      dto.formatId === undefined
        ? undefined
        : await this.validatedFormatId(workspaceId, channelId, dto.formatId);
    const updated = await this.prisma.telegramPostPlannerSlot.update({
      where: { id: slotId },
      data: {
        formatId,
        postGroupIds,
        weekday: dto.weekday,
        time: dto.time,
        timezone,
        position: dto.position,
        isActive: dto.isActive,
      },
    });
    return serializePlannerSlot(updated);
  }

  async deleteSlot(userId: string, channelId: string, slotId: string) {
    const { workspaceId } = await this.channelContext(userId, channelId);
    const slot = await this.prisma.telegramPostPlannerSlot.findFirst({
      where: { id: slotId, workspaceId, telegramChannelId: channelId },
    });
    if (!slot)
      throw telegramPostsNotFound(
        'TELEGRAM_POST_PLANNER_SLOT_NOT_FOUND',
        'Planner slot not found',
      );
    const deleted = await this.prisma.telegramPostPlannerSlot.delete({
      where: { id: slotId },
    });
    return serializePlannerSlot(deleted);
  }

  async mutateSlotsBatch(
    userId: string,
    channelId: string,
    dto: PostPlannerSlotBatchDto,
    onProgress?: (item: unknown, current: number, total: number) => void,
  ) {
    const results: Array<Record<string, unknown>> = [];
    for (const [index, mutation] of dto.items.entries()) {
      try {
        const slot =
          mutation.action === 'CREATE'
            ? await this.createSlot(
                userId,
                channelId,
                mutation.data as CreatePostPlannerSlotDto,
              )
            : mutation.action === 'UPDATE'
              ? await this.updateSlot(
                  userId,
                  channelId,
                  mutation.slotId || '',
                  mutation.data as UpdatePostPlannerSlotDto,
                )
              : await this.deleteSlot(userId, channelId, mutation.slotId || '');
        const item = {
          index,
          slotId: slot.id,
          success: true,
          action: mutation.action,
          message: `${mutation.action.toLowerCase()} slot ${index + 1}`,
        };
        results.push(item);
        onProgress?.(item, index + 1, dto.items.length);
      } catch (error) {
        const item = {
          index,
          slotId: mutation.slotId,
          success: false,
          action: 'FAILED',
          error:
            error instanceof Error
              ? error.message
              : 'Could not change planner slot',
          message: `Failed slot ${index + 1}`,
        };
        results.push(item);
        onProgress?.(item, index + 1, dto.items.length);
      }
    }
    return {
      total: results.length,
      successCount: results.filter((item) => item.success).length,
      failedCount: results.filter((item) => !item.success).length,
      skippedCount: 0,
      results,
    };
  }

  async preview(
    userId: string,
    channelId: string,
    dto: PostPlannerPreviewDto,
  ): Promise<TelegramPostPlannerPreviewResult> {
    const { workspaceId, timezone: workspaceTimezone } =
      await this.channelContext(userId, channelId);
    return this.buildPreview(workspaceId, channelId, workspaceTimezone, dto);
  }

  async apply(
    userId: string,
    channelId: string,
    dto: PostPlannerApplyDto,
  ): Promise<TelegramPostPlannerApplyResult> {
    const { workspaceId, timezone: workspaceTimezone } =
      await this.channelContext(userId, channelId);
    const preview = await this.buildPreview(
      workspaceId,
      channelId,
      workspaceTimezone,
      dto,
    );
    if (!preview.assignments.length) throw noPlannerAssignments();
    return this.applyPreview(
      userId,
      { workspaceId, telegramChannelId: channelId },
      preview,
      randomUUID(),
    );
  }

  private async applyPreview(
    userId: string,
    scope: { workspaceId: string; telegramChannelId: string },
    preview: TelegramPostPlannerPreviewResult,
    plannerRunId: string,
  ): Promise<TelegramPostPlannerApplyResult> {
    const schedule =
      await this.telegramManagedPostBulkService.scheduleManagedPostsBatch(
        userId,
        scope.telegramChannelId,
        {
          items: preview.assignments.map((assignment) => ({
            postId: assignment.postId,
            scheduledAt: assignment.scheduledAt,
          })),
        },
      );
    const successfulPostIds = new Set(
      schedule.results
        .filter((item) => item.success)
        .map((item) => item.postId)
        .filter((postId): postId is string => Boolean(postId)),
    );
    await this.prisma.$transaction(async (tx) => {
      for (const assignment of preview.assignments) {
        if (!successfulPostIds.has(assignment.postId)) continue;
        if (!(await recordPlannerAssignment(tx, scope, assignment, plannerRunId)))
          throw managedPostNotFound();
      }
    });
    return { plannerRunId, preview, schedule };
  }

  async rerollDay(
    userId: string,
    channelId: string,
    dto: PostPlannerRerollDayDto,
  ): Promise<TelegramPostPlannerApplyResult> {
    const { workspaceId, timezone: workspaceTimezone } =
      await this.channelContext(userId, channelId);
    const timezone = dto.timezone?.trim() || workspaceTimezone;
    this.assertTimezone(timezone);
    const day = plannerDateKeyFromInput(dto.date, timezone);
    const dayStart = zonedDateTimeToUtc(day, '00:00', timezone);
    const dayEndCursor = new Date(`${day}T00:00:00.000Z`);
    dayEndCursor.setUTCDate(dayEndCursor.getUTCDate() + 1);
    const dayEnd = zonedDateTimeToUtc(
      dayEndCursor.toISOString().slice(0, 10),
      '00:00',
      timezone,
    );
    if (dayEnd.getTime() <= Date.now()) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_SCHEDULE_IN_PAST',
        'Only future planner days can be rerolled',
      );
    }
    const scope = { workspaceId, telegramChannelId: channelId };
    const { formatIds } = await this.requestedFormats(workspaceId, channelId, dto);
    const groupIds = await this.validatedPostGroupIds(
      workspaceId,
      channelId,
      dto.postGroupIds ?? [],
    );
    const limit = dto.limit ?? 50;
    const rerollOffset = (dto.rerollOffset ?? 0) + 1;
    const plannerRunId = randomUUID();
    const { done, failed, withdrawnIds } = await replacePlannedPosts({
      prisma: this.prisma,
      publication: this.telegramManagedPostPublicationService,
      userId,
      scope,
      day,
      bounds: { start: dayStart, end: dayEnd },
      timezone,
      drafts: rotatePlannerItems(
        await loadEligibleTelegramPlannerPosts(
          this.prisma, workspaceId, channelId, groupIds, [], limit,
        ),
        rerollOffset,
      ),
      acceptsFormat: (id) =>
        !formatIds.length || (id !== null && formatIds.includes(id)),
      limit,
      plannerRunId,
    });
    // Times that were already free that day are filled as before.
    const preview = await this.buildPreview(workspaceId, channelId, workspaceTimezone, {
      from: day,
      to: day,
      timezone,
      postGroupIds: dto.postGroupIds,
      formatIds: dto.formatIds,
      formatWeights: dto.formatWeights,
      limit,
      rerollOffset,
      excludePostIds: [...withdrawnIds, ...failed.map((item) => item.postId)],
    });
    preview.assignments = preview.assignments.slice(0, limit - done.length);
    if (!preview.assignments.length && !done.length && !failed.length)
      throw noPlannerAssignments();
    const filled = preview.assignments.length
      ? await this.applyPreview(userId, scope, preview, plannerRunId)
      : null;
    return withReplacedPosts({ plannerRunId, preview, schedule: filled?.schedule }, done, failed);
  }

  private async requestedFormats(
    workspaceId: string,
    channelId: string,
    dto: Pick<PostPlannerPreviewDto, 'formatIds' | 'formatWeights'>,
  ) {
    const formatWeights = this.validatedFormatWeights(dto.formatWeights);
    const weightedFormatIds = [...formatWeights.entries()]
      .filter(([, weight]) => weight > 0)
      .map(([formatId]) => formatId);
    if (formatWeights.size && !weightedFormatIds.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PLANNER_NO_ASSIGNMENTS',
        'At least one planner format frequency must be enabled',
      );
    }
    const formatIdInput = dto.formatIds?.length
      ? dto.formatIds
      : weightedFormatIds;
    const requestedFormatIds = (
      await this.validatedFormatIds(workspaceId, channelId, formatIdInput)
    ).filter((formatId) => (formatWeights.get(formatId) ?? 100) > 0);
    if (formatIdInput.length && !requestedFormatIds.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PLANNER_NO_ASSIGNMENTS',
        'At least one planner format frequency must be enabled',
      );
    }
    return { formatWeights, formatIds: requestedFormatIds };
  }

  private async buildPreview(
    workspaceId: string,
    channelId: string,
    workspaceTimezone: string,
    dto: PostPlannerPreviewDto,
  ): Promise<TelegramPostPlannerPreviewResult> {
    const timezone = dto.timezone?.trim() || workspaceTimezone;
    this.assertTimezone(timezone);
    const from = plannerDateKeyFromInput(dto.from, timezone);
    const to = plannerDateKeyFromInput(dto.to, timezone);
    if (to < from)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PLANNER_RANGE_INVALID',
        'Planner range is invalid',
      );
    const dateKeys = plannerDateKeys(from, to);
    if (dateKeys.length > 62) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PLANNER_RANGE_INVALID',
        'Planner range is limited to 62 days',
        { maxDays: 62 },
      );
    }
    const requestedGroupIds = await this.validatedPostGroupIds(
      workspaceId,
      channelId,
      dto.postGroupIds ?? [],
    );
    const { formatWeights, formatIds: requestedFormatIds } =
      await this.requestedFormats(workspaceId, channelId, dto);
    const slots = await this.loadMatchingSlots(
      workspaceId,
      channelId,
      dateKeys,
      requestedGroupIds,
      requestedFormatIds,
      timezone,
    );
    const scheduledAts = slots.map((slot) =>
      zonedDateTimeToUtc(slot.date, slot.time, slot.timezone),
    );
    const occupied = await this.prisma.telegramManagedPost.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        status: TelegramManagedPostStatus.SCHEDULED,
        scheduledAt: { in: scheduledAts },
      },
      select: { scheduledAt: true },
    });
    const occupiedTimes = new Set(
      occupied
        .map((post) => post.scheduledAt?.toISOString() ?? null)
        .filter((value): value is string => Boolean(value)),
    );
    const weightedSlots = orderSlotsByFormatWeights(
      slots
        .map((slot) => ({
          ...slot,
          scheduledAt: zonedDateTimeToUtc(slot.date, slot.time, slot.timezone),
        }))
        .filter((slot) => slot.scheduledAt.getTime() > Date.now())
        .filter((slot) => !occupiedTimes.has(slot.scheduledAt.toISOString()))
        .sort((left, right) => {
          const constraintDelta =
            plannerSlotConstraintScore(left) -
            plannerSlotConstraintScore(right);
          if (constraintDelta !== 0) return constraintDelta;
          const timeDelta =
            left.scheduledAt.getTime() - right.scheduledAt.getTime();
          if (timeDelta !== 0) return timeDelta;
          return (
            left.position - right.position || left.id.localeCompare(right.id)
          );
        }),
      formatWeights,
    );
    const scope = { workspaceId, telegramChannelId: channelId };
    const freeSlots = [
      ...new Map(weightedSlots.map((slot) => [+slot.scheduledAt, slot])).values(),
    ];
    const availableSlots = await automaticContentSlots(
      this.prisma, scope, workspaceTimezone,
      await slotsOutsideAdTops(this.prisma, scope, freeSlots),
      scheduledAts,
    );
    const posts = await loadEligibleTelegramPlannerPosts(
      this.prisma,
      workspaceId,
      channelId,
      requestedGroupIds,
      dto.excludePostIds ?? [],
      dto.limit ?? 50,
    );
    const remainingPosts = rotatePlannerItems(posts, dto.rerollOffset ?? 0);
    const assignments: TelegramPostPlannerAssignment[] = [];
    for (const slot of availableSlots) {
      const postIndex = pickPlannerPostForSlot(remainingPosts, slot);
      if (postIndex < 0) continue;
      const [post] = remainingPosts.splice(postIndex, 1);
      assignments.push(plannerAssignment(post, slot, slot.scheduledAt));
      if (assignments.length >= (dto.limit ?? 50)) break;
    }
    assignments.sort((left, right) => {
      const timeDelta =
        new Date(left.scheduledAt).getTime() -
        new Date(right.scheduledAt).getTime();
      if (timeDelta !== 0) return timeDelta;
      return left.slotId.localeCompare(right.slotId);
    });
    return {
      from,
      to,
      timezone,
      assignments,
      summary: {
        eligiblePosts: posts.length,
        availableSlots: availableSlots.length,
        plannedPosts: assignments.length,
        unfilledSlots: Math.max(0, availableSlots.length - assignments.length),
      },
    };
  }

  private async requireFormat(
    workspaceId: string,
    channelId: string,
    formatId: string,
  ) {
    const format = await this.prisma.telegramPostPlannerFormat.findFirst({
      where: { id: formatId, workspaceId, telegramChannelId: channelId },
      select: { id: true },
    });
    if (!format)
      throw telegramPostsNotFound(
        'TELEGRAM_POST_PLANNER_FORMAT_NOT_FOUND',
        'Planner format not found',
      );
  }

  private async validatedFormatId(
    workspaceId: string,
    channelId: string,
    formatId?: string | null,
  ) {
    const trimmed = formatId?.trim() || null;
    if (!trimmed) return null;
    await this.requireFormat(workspaceId, channelId, trimmed);
    return trimmed;
  }

  private async validatedFormatIds(
    workspaceId: string,
    channelId: string,
    formatIds: string[],
  ) {
    const unique = [
      ...new Set(formatIds.map((id) => id.trim()).filter(Boolean)),
    ];
    if (!unique.length) return [];
    const count = await this.prisma.telegramPostPlannerFormat.count({
      where: { id: { in: unique }, workspaceId, telegramChannelId: channelId },
    });
    if (count !== unique.length) {
      throw telegramPostsNotFound(
        'TELEGRAM_POST_PLANNER_FORMAT_NOT_FOUND',
        'One or more planner formats were not found',
      );
    }
    return unique;
  }

  private validatedFormatWeights(formatWeights?: Record<string, number>) {
    const entries = Object.entries(formatWeights ?? {});
    const normalized = new Map<string, number>();
    for (const [formatId, rawWeight] of entries) {
      const trimmedFormatId = formatId.trim();
      const weight = Number(rawWeight);
      if (!trimmedFormatId || !Number.isFinite(weight)) {
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_INVALID_SCHEDULE',
          'Planner format frequency is invalid',
        );
      }
      if (weight < 0 || weight > 100) {
        throw telegramPostsBadRequest(
          'TELEGRAM_POST_INVALID_SCHEDULE',
          'Planner format frequency must be between 0 and 100',
        );
      }
      normalized.set(trimmedFormatId, weight);
    }
    return normalized;
  }

  private async validatedPostGroupIds(
    workspaceId: string,
    channelId: string,
    postGroupIds: string[],
  ) {
    const unique = [
      ...new Set(postGroupIds.map((id) => id.trim()).filter(Boolean)),
    ];
    if (!unique.length) return [];
    const count = await this.prisma.postGroup.count({
      where: { id: { in: unique }, workspaceId, telegramChannelId: channelId },
    });
    if (count !== unique.length) {
      throw postGroupNotFound();
    }
    return unique;
  }

  private async loadMatchingSlots(
    workspaceId: string,
    channelId: string,
    dateKeys: string[],
    postGroupIds: string[],
    formatIds: string[],
    timezone: string,
  ) {
    const weekdays = [...new Set(dateKeys.map(plannerWeekday))];
    const slots = await this.prisma.telegramPostPlannerSlot.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        isActive: true,
        OR: [{ weekday: { in: weekdays } }, { formatId: { not: null } }],
        ...(formatIds.length ? { formatId: { in: formatIds } } : {}),
      },
      orderBy: [{ weekday: 'asc' }, { position: 'asc' }, { time: 'asc' }],
    });
    return dateKeys.flatMap((date) =>
      slots
        .filter(
          (slot) =>
            slot.formatId != null || slot.weekday === plannerWeekday(date),
        )
        .filter(
          (slot) =>
            !postGroupIds.length ||
            !slot.postGroupIds.length ||
            slot.postGroupIds.some((id) => postGroupIds.includes(id)),
        )
        .map((slot) => ({
          ...slot,
          date,
          timezone: slot.timezone || timezone,
        })),
    );
  }
}
