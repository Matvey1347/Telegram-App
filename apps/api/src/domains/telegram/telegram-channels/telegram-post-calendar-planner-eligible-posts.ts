import { zonedDateTimeToUtc } from '../telegram-ad-sales/domain/timezone';
import { organicManagedPostWhere } from './telegram-managed-draft-editorial';
import { PrismaService } from '../../../prisma/prisma.service';

export type EligiblePlannerPost = {
  id: string;
  title: string;
  groupId: string | null;
  groupPosition: number | null;
  createdAt: Date;
};

export async function loadEligibleTelegramPlannerPosts(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
  postGroupIds: string[],
  excludePostIds: string[],
  limit: number,
  now = new Date(),
): Promise<EligiblePlannerPost[]> {
  const settings = await prisma.telegramAiPostingSettings.findFirst({
    where: { workspaceId, telegramChannelId: channelId },
    select: { draftExpirationDays: true },
  });
  const expirationDays = settings?.draftExpirationDays ?? 30;
  const expiredBefore = new Date(
    now.getTime() - expirationDays * 24 * 60 * 60 * 1000,
  );
  await prisma.telegramManagedPost.updateMany({
    where: {
      workspaceId,
      telegramChannelId: channelId,
      origin: 'SYSTEM',
      status: 'DRAFT',
      aiPostingRecheckRequired: false,
      createdAt: { lt: expiredBefore },
      aiPostingGeneration: { isNot: null },
    },
    data: { aiPostingRecheckRequired: true },
  });
  return prisma.telegramManagedPost.findMany({
    where: {
      workspaceId,
      telegramChannelId: channelId,
      origin: 'SYSTEM',
      status: 'DRAFT',
      aiPostingRecheckRequired: false,
      text: { not: null },
      adSalePlacements: { none: {} },
      OR: [
        { aiPostingGeneration: { is: null } },
        { createdAt: { gte: expiredBefore } },
      ],
      ...(excludePostIds.length
        ? { id: { notIn: [...new Set(excludePostIds)] } }
        : {}),
      ...(postGroupIds.length ? { groupId: { in: postGroupIds } } : {}),
    },
    select: {
      id: true,
      title: true,
      groupId: true,
      groupPosition: true,
      createdAt: true,
    },
    orderBy: [{ groupPosition: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
  });
}

/** A manual move can leave planner metadata on the post. Never withdraw that booking. */
export async function loadUnmovedPlannerPosts(
  prisma: PrismaService,
  scope: { workspaceId: string; telegramChannelId: string },
  day: string,
  start: Date,
  end: Date,
  timezone: string,
  postId?: string,
) {
  const posts = await prisma.telegramManagedPost.findMany({
    where: {
      ...organicManagedPostWhere(scope),
      ...(postId && { id: postId }),
      status: 'SCHEDULED',
      plannerRunId: { not: null },
      plannerSlotId: { not: null },
      scheduleTargetAt: null,
      scheduledAt: { gte: start, lt: end },
    },
    orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      scheduledAt: true,
      plannerPlannedAt: true,
      plannerSlot: {
        select: {
          id: true,
          formatId: true,
          postGroupIds: true,
          time: true,
          timezone: true,
        },
      },
      revisions: {
        where: { ...scope, status: 'SCHEDULED', reason: 'before_schedule' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { createdAt: true },
      },
    },
  });
  return posts.filter(
    ({ scheduledAt, plannerSlot: slot, plannerPlannedAt, revisions }) =>
      slot &&
      scheduledAt &&
      !(
        revisions[0] &&
        (!plannerPlannedAt || revisions[0].createdAt > plannerPlannedAt)
      ) &&
      +scheduledAt ===
        +zonedDateTimeToUtc(day, slot.time, slot.timezone || timezone),
  );
}
