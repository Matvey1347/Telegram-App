/** Pure transforms of the placement store: no queries, writes or claims. */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { TelegramManagedPost } from '@prisma/client';
import type { CrossPromotionPlacementPost } from '@telegram-system/shared';
import type { CreateCrossPromotionPlanDto } from './dto';
import type { ScheduledPost as ScheduledPlacement } from './cross-promotion-placement-input';

export const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

/** The linked posts that still exist, those Telegram holds and those in flight. */
/** A Telegram schedule that was cancelled before the post ever went out. */
export function cancelledUnsent(
  post: Pick<
    TelegramManagedPost,
    'telegramMessageIds' | 'telegramRemoteStatus'
  >,
) {
  return (
    post.telegramRemoteStatus === 'AUTO_DELETED' &&
    post.telegramMessageIds.length === 0
  );
}

export function cleanupPostView(
  linked: ScheduledPlacement[],
  posts: Pick<
    TelegramManagedPost,
    | 'id'
    | 'status'
    | 'telegramMessageIds'
    | 'telegramScheduledMessageIds'
    | 'telegramRemoteStatus'
  >[],
) {
  const existing = new Set(posts.map(({ id }) => id));
  const remote = posts
    .filter(
      (post) =>
        post.status === 'PUBLISHED' ||
        post.telegramMessageIds.length > 0 ||
        post.telegramScheduledMessageIds.length > 0 ||
        post.telegramRemoteStatus === 'AUTO_DELETED',
    )
    .map(({ id }) => id);
  return {
    placements: linked.filter(({ managedPostId }) =>
      existing.has(managedPostId),
    ),
    remotePostIds: remote,
    cancelledPostIds: posts.filter(cancelledUnsent).map(({ id }) => id),
    /** Posts being sent right now: their outcome is not known yet. */
    inFlightPostIds: posts
      .filter((post) => post.status === 'PUBLISHING')
      .map(({ id }) => id),
  };
}

/** The stored post and placements after one publication is replaced. */
export function publicationReplacement(
  row: { placementPostIds: unknown; publicationPost: unknown },
  publicationId: string,
  dto: CreateCrossPromotionPlanDto,
  replacements: ScheduledPlacement[],
  keepSiblings: boolean,
) {
  const placements = json<ScheduledPlacement[]>(row.placementPostIds, []);
  const stored = row.publicationPost as CrossPromotionPlacementPost;
  const changed = dto.publicationPost.publisherPublications?.find(
    (item) => item.id === publicationId,
  );
  return {
    publicationPost:
      keepSiblings && stored.publisherPublications?.length && changed
        ? {
            ...stored,
            publisherPublications: stored.publisherPublications.map((item) =>
              item.id === publicationId ? changed : item,
            ),
          }
        : dto.publicationPost,
    placementPostIds: [
      ...placements.filter((item) => item.publicationId !== publicationId),
      ...replacements,
    ],
  };
}

/** The same for one channel of a publication; throws if it is unknown. */
export function channelReplacement(
  row: { placementPostIds: unknown; publicationPost: unknown },
  publicationId: string,
  channelId: string,
  dto: CreateCrossPromotionPlanDto,
  replacement: ScheduledPlacement,
) {
  const currentPost = json<CrossPromotionPlacementPost>(row.publicationPost, {
    title: '',
    text: '',
    imageUrls: [],
    buttonRows: [],
  });
  const nextPublication = dto.publicationPost.publisherPublications?.find(
    (publication) => publication.id === publicationId,
  );
  const nextPlacement = nextPublication?.placements.find(
    (placement) => placement.telegramChannelId === channelId,
  );
  if (!nextPublication || !nextPlacement)
    throw new BadRequestException('Partner-post channel placement not found');
  const currentPublication = currentPost.publisherPublications?.find(
    (publication) => publication.id === publicationId,
  );
  if (!currentPublication)
    throw new NotFoundException('Partner post publication not found');
  const publicationPost = {
    ...currentPost,
    publisherPublications: currentPost.publisherPublications?.map(
      (publication) =>
        publication.id !== publicationId
          ? publication
          : {
              ...publication,
              placements: publication.placements.map((placement) =>
                placement.telegramChannelId === channelId
                  ? nextPlacement
                  : placement,
              ),
            },
    ),
  };
  const placements = json<ScheduledPlacement[]>(row.placementPostIds, []);
  return {
    publicationPost,
    placementPostIds: [
      ...placements.filter(
        (placement) =>
          placement.publicationId !== publicationId ||
          placement.telegramChannelId !== channelId,
      ),
      replacement,
    ],
  };
}
