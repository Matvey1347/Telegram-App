import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import type { PrismaService } from '../../../prisma/prisma.service';
import { unsentChanges } from './cross-promotion-unsent-changes';
import { unsentRemovals } from './cross-promotion-unsent-removal';
import type { CreateCrossPromotionPlanDto } from './dto';

/** Future slots a save of a started plan drops, with their Telegram posts. */
export async function storedUnsentRemovals(
  prisma: PrismaService,
  workspaceId: string,
  id: string,
  dto: CreateCrossPromotionPlanDto,
) {
  const row = await prisma.crossPromotionPlan.findFirst({
    where: { id, workspaceId, status: { in: ['SCHEDULED', 'ACTIVE'] } },
    select: { scheduledAt: true, publicationPost: true, placementPostIds: true },
  });
  if (!row || row.scheduledAt.getTime() > Date.now()) return [];
  return unsentRemovals(row, dto);
}

/** Future slots whose time or content a save of a started plan changes. */
export async function storedUnsentChanges(
  prisma: PrismaService,
  workspaceId: string,
  id: string,
  dto: CreateCrossPromotionPlanDto,
) {
  const row = await prisma.crossPromotionPlan.findFirst({
    where: { id, workspaceId, status: { in: ['SCHEDULED', 'ACTIVE'] } },
    select: { scheduledAt: true, publicationPost: true, placementPostIds: true },
  });
  if (!row || row.scheduledAt.getTime() > Date.now())
    return { moves: [], edits: [] };
  return unsentChanges(row, dto);
}

/** The stored plan under a claim: what removals are checked against. */
export function claimedPlanSnapshot(
  prisma: PrismaService,
  workspaceId: string,
  id: string,
  revision: number,
) {
  return prisma.crossPromotionPlan.findFirst({
    where: { id, workspaceId, status: 'RESCHEDULING', revision },
    select: { publicationPost: true, placementPostIds: true },
  });
}

/** Display data of channels for a job's failed steps. */
export async function channelSummaries(
  prisma: PrismaService,
  workspaceId: string,
  ids: string[],
) {
  const rows = await prisma.telegramChannel.findMany({
    where: { workspaceId, id: { in: ids } },
    select: { id: true, title: true, photoUrl: true, presentationIcon: true },
  });
  return rows.map(({ id, title, photoUrl, presentationIcon }) => ({
    id,
    title,
    avatarPresentation:
      iconToResolvedEmoji(presentationIcon) ??
      (photoUrl ? { type: 'image' as const, id, url: photoUrl } : null),
  }));
}
