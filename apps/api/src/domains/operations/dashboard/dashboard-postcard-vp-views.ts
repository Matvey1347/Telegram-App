import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * Views of published mutual-promotion (VP) posts that carried each channel's
 * link: posts delivered to OTHER channels of the same folder in the period.
 * A channel without any measured view stays null (not zero).
 */
export async function readVpViews(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  from: Date,
  to: Date,
): Promise<Map<string, number>> {
  const views = new Map<string, number>();
  if (!channelIds.length) return views;
  const deliveries = await prisma.mutualPromotionPostDelivery.findMany({
    where: {
      workspaceId,
      status: 'PUBLISHED',
      publishedAt: { gte: from, lte: to },
      folderPost: {
        folder: {
          participants: { some: { telegramChannelId: { in: channelIds } } },
        },
      },
    },
    select: {
      telegramChannelId: true,
      managedPost: {
        select: { telegramPost: { select: { viewsCount: true } } },
      },
      folderPost: {
        select: {
          folder: {
            select: { participants: { select: { telegramChannelId: true } } },
          },
        },
      },
    },
  });
  for (const delivery of deliveries) {
    const count = delivery.managedPost?.telegramPost?.viewsCount;
    if (count == null) continue;
    for (const { telegramChannelId } of delivery.folderPost.folder
      .participants) {
      if (
        telegramChannelId === delivery.telegramChannelId ||
        !channelIds.includes(telegramChannelId)
      )
        continue;
      views.set(telegramChannelId, (views.get(telegramChannelId) ?? 0) + count);
    }
  }
  return views;
}
