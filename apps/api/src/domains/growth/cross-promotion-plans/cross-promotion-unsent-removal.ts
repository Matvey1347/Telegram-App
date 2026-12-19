import type { CrossPromotionPlacementPost } from '@telegram-system/shared';
import type { ScheduledPost } from './cross-promotion-placement-input';
import type { CreateCrossPromotionPlanDto } from './dto';

export type UnsentRemoval = {
  publicationId: string;
  telegramChannelId: string;
  managedPostId: string;
};

type StoredPlan = {
  publicationPost?: unknown;
  placementPostIds?: unknown;
};

const publications = (post?: unknown) =>
  (post as CrossPromotionPlacementPost | undefined)?.publisherPublications ??
  [];

const same = (
  a: { publicationId?: string | null; telegramChannelId: string },
  b: { publicationId: string; telegramChannelId: string },
) =>
  a.publicationId === b.publicationId &&
  a.telegramChannelId === b.telegramChannelId;

/**
 * Future slots the form drops, each with the one Telegram post that holds it.
 * A slot whose post is not proven (no link, or two) stays with the guard,
 * which refuses the save: removal never guesses which post to delete.
 */
export function unsentRemovals(
  existing: StoredPlan,
  dto: CreateCrossPromotionPlanDto,
  now = Date.now(),
): UnsentRemoval[] {
  const links = Array.isArray(existing.placementPostIds)
    ? (existing.placementPostIds as ScheduledPost[])
    : [];
  const kept = new Set(
    publications(dto.publicationPost).flatMap((publication) =>
      publication.placements.map(
        (slot) => `${publication.id}:${slot.telegramChannelId}`,
      ),
    ),
  );
  return publications(existing.publicationPost).flatMap((publication) =>
    publication.placements.flatMap((slot) => {
      const ref = {
        publicationId: publication.id,
        telegramChannelId: slot.telegramChannelId,
      };
      if (kept.has(`${ref.publicationId}:${ref.telegramChannelId}`)) return [];
      if (Date.parse(slot.scheduledAt) <= now) return [];
      const owned = links.filter((link) => same(link, ref));
      return owned.length === 1
        ? [{ ...ref, managedPostId: owned[0].managedPostId }]
        : [];
    }),
  );
}

/** The form with the given stored slots put back (it keeps what Telegram still holds). */
export function restoreSlots(
  existing: StoredPlan,
  dto: CreateCrossPromotionPlanDto,
  slots: UnsentRemoval[],
): CreateCrossPromotionPlanDto {
  if (!slots.length) return dto;
  const next = publications(dto.publicationPost).map((publication) => ({
    ...publication,
    placements: [...publication.placements],
  }));
  const channels = new Set(dto.publisherChannelIds);
  for (const publication of publications(existing.publicationPost))
    for (const slot of publication.placements) {
      if (
        !slots.some((item) =>
          same(item, { publicationId: publication.id, ...slot }),
        )
      )
        continue;
      let target = next.find(({ id }) => id === publication.id);
      if (!target) next.push((target = { ...publication, placements: [] }));
      target.placements.push(slot);
      channels.add(slot.telegramChannelId);
    }
  return {
    ...dto,
    publisherChannelIds: [...channels],
    publicationPost: { ...dto.publicationPost, publisherPublications: next },
  };
}
