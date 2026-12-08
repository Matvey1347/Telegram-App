import { BadRequestException, ConflictException } from '@nestjs/common';
import type { CrossPromotionPlan } from '@prisma/client';
import type {
  CrossPromotionLocalRescheduleChange,
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
} from '@telegram-system/shared';
import { parseRescheduleInstant } from '../../telegram/telegram-channels/telegram-local-reschedule.service';
import type { CreateCrossPromotionPlanDto } from './dto';
import {
  publisherPublications,
  type ScheduledPost,
} from './cross-promotion-placement-input';

export const legacyPublicationId = 'legacy-publisher-publication';

export function promotionPlacementKey(
  publicationId: string | null | undefined,
  channelId: string,
) {
  return JSON.stringify([publicationId ?? legacyPublicationId, channelId]);
}

export function prepareLocalPromotionSchedule(
  row: CrossPromotionPlan,
  changes: CrossPromotionLocalRescheduleChange[],
) {
  const post = row.publicationPost as CrossPromotionPlacementPost;
  const original: CreateCrossPromotionPlanDto = {
    kind: row.kind,
    title: row.title,
    advertiserId: row.advertiserId,
    partnerTelegramUsername: row.partnerTelegramUsername,
    publisherChannelIds: row.publisherChannelIds,
    partnerChannelIds: row.partnerChannelIds,
    targets: row.targets as unknown as CrossPromotionTargetInput[],
    publicationPost: post,
    scheduledAt: row.scheduledAt.toISOString(),
    trackingEndsAt: row.trackingEndsAt?.toISOString(),
  };
  const publications = publisherPublications(original);
  if (!Array.isArray(row.placementPostIds))
    throw new ConflictException(
      'The promotion placement manifest is unavailable.',
    );
  const links = row.placementPostIds as unknown as ScheduledPost[];
  const linksByKey = new Map(
    links.map((link) => [
      promotionPlacementKey(link.publicationId, link.telegramChannelId),
      link,
    ]),
  );
  const changeByKey = new Map(
    changes.map((change) => [
      promotionPlacementKey(change.publicationId, change.channelId),
      change,
    ]),
  );
  if (
    linksByKey.size !== links.length ||
    changeByKey.size !== changes.length ||
    new Set(changes.map((change) => change.postId)).size !== changes.length
  )
    throw new ConflictException(
      'The promotion placement identities are ambiguous.',
    );
  const matched = new Set<string>();
  const nextPublications = publications.map((publication) => ({
    ...publication,
    placements: publication.placements.map((placement) => {
      const key = promotionPlacementKey(
        publication.id,
        placement.telegramChannelId,
      );
      const change = changeByKey.get(key);
      if (!change) return placement;
      const link = linksByKey.get(key);
      const originalAt = parseRescheduleInstant(change.originalScheduledAt);
      const scheduledAt = parseRescheduleInstant(change.scheduledAt);
      if (
        matched.has(key) ||
        link?.managedPostId !== change.postId ||
        Date.parse(placement.scheduledAt) !== +originalAt
      )
        throw new ConflictException(
          'The original promotion placement has changed.',
        );
      if (+originalAt === +scheduledAt)
        throw new BadRequestException('Choose a different publication time.');
      matched.add(key);
      const deleteAt = placement.deleteAt
        ? new Date(
            Date.parse(placement.deleteAt) + (+scheduledAt - +originalAt),
          ).toISOString()
        : null;
      return {
        ...placement,
        scheduledAt: scheduledAt.toISOString(),
        ...(placement.deleteAt && { deleteAt }),
      };
    }),
  }));
  if (matched.size !== changes.length)
    throw new ConflictException(
      'The promotion placement is no longer available.',
    );
  const mirrored = post.publisherPlacements?.map((placement) => {
    const matches = publications.flatMap((publication, index) =>
      publication.placements.flatMap((slot) =>
        slot.telegramChannelId === placement.telegramChannelId &&
        Date.parse(slot.scheduledAt) === Date.parse(placement.scheduledAt)
          ? [index]
          : [],
      ),
    );
    const index = matches.includes(0)
      ? 0
      : matches.length === 1
        ? matches[0]
        : null;
    if (index === null) return placement;
    const next = nextPublications[index].placements.find(
      (slot) => slot.telegramChannelId === placement.telegramChannelId,
    );
    if (!next || next.scheduledAt === placement.scheduledAt) return placement;
    return {
      ...placement,
      scheduledAt: next.scheduledAt,
      ...(placement.deleteAt && { deleteAt: next.deleteAt }),
    };
  });
  const nextPost = post.publisherPublications?.length
    ? {
        ...post,
        publisherPublications: nextPublications,
        ...(mirrored && { publisherPlacements: mirrored }),
      }
    : { ...post, publisherPlacements: nextPublications[0].placements };
  const previousStart = Math.min(
    ...publications.flatMap((publication) =>
      publication.placements.map((placement) =>
        Date.parse(placement.scheduledAt),
      ),
    ),
  );
  const nextStart = Math.min(
    ...nextPublications.flatMap((publication) =>
      publication.placements.map((placement) =>
        Date.parse(placement.scheduledAt),
      ),
    ),
  );
  const scheduledAt =
    +row.scheduledAt === previousStart
      ? new Date(nextStart).toISOString()
      : row.scheduledAt.toISOString();
  const partner = post.partnerPublications?.length
    ? post.partnerPublications.flatMap((publication) => publication.placements)
    : (post.partnerPlacements ?? []);
  const end = (items: typeof publications) =>
    Math.max(
      ...[
        ...items.flatMap((publication) => publication.placements),
        ...partner,
      ].flatMap((slot) => (slot.deleteAt ? [Date.parse(slot.deleteAt)] : [])),
    );
  const oldEnd = end(publications);
  const newEnd = end(nextPublications);
  const trackingEndsAt =
    row.trackingEndsAt &&
    +row.trackingEndsAt === oldEnd &&
    Number.isFinite(newEnd)
      ? new Date(newEnd).toISOString()
      : original.trackingEndsAt;
  return {
    ...original,
    publicationPost: nextPost,
    scheduledAt,
    trackingEndsAt,
  };
}
