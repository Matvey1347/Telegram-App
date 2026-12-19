import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlacementPost,
} from '@telegram-system/shared';
import type { ScheduledPost } from './cross-promotion-placement-input';
import { contentSignature, editorKept } from './cross-promotion-unsent-slot-guard';
import type { CreateCrossPromotionPlanDto } from './dto';

export { contentSignature };
export type UnsentSlotRef = {
  publicationId: string;
  telegramChannelId: string;
  managedPostId: string;
};
export type UnsentMove = UnsentSlotRef & { from: Date; to: Date };
export type UnsentEdit = UnsentSlotRef;
export type UnsentChanges = { moves: UnsentMove[]; edits: UnsentEdit[] };

type StoredPlan = { publicationPost?: unknown; placementPostIds?: unknown };
type Publication = NonNullable<
  CrossPromotionPlacementPost['publisherPublications']
>[number];
const publications = (post?: unknown): Publication[] =>
  (post as CrossPromotionPlacementPost | undefined)?.publisherPublications ?? [];

/**
 * Future slots whose time or content the form changes, each with the one
 * Telegram post that holds it. A slot whose post is not proven (no link, or
 * two) stays with the guard, which refuses the save; nothing is guessed.
 */
export function unsentChanges(
  existing: StoredPlan,
  dto: CreateCrossPromotionPlanDto,
  now = Date.now(),
): UnsentChanges {
  const links = Array.isArray(existing.placementPostIds)
    ? (existing.placementPostIds as ScheduledPost[])
    : [];
  const next = new Map(
    publications(dto.publicationPost).map((item) => [item.id, item]),
  );
  const changes: UnsentChanges = { moves: [], edits: [] };
  for (const before of publications(existing.publicationPost)) {
    const after = next.get(before.id);
    if (!after) continue;
    const edited = contentSignature(before.post) !== contentSignature(after.post);
    for (const slot of before.placements) {
      const target = after.placements.find(
        (item) => item.telegramChannelId === slot.telegramChannelId,
      );
      if (!target || Date.parse(slot.scheduledAt) <= now) continue;
      const owned = links.filter(
        (link) =>
          link.publicationId === before.id &&
          link.telegramChannelId === slot.telegramChannelId,
      );
      if (owned.length !== 1) continue;
      const ref = {
        publicationId: before.id,
        telegramChannelId: slot.telegramChannelId,
        managedPostId: owned[0].managedPostId,
      };
      if (!editorKept(slot.scheduledAt, target.scheduledAt))
        changes.moves.push({
          ...ref,
          from: new Date(slot.scheduledAt),
          to: new Date(target.scheduledAt),
        });
      if (edited) changes.edits.push(ref);
    }
  }
  return changes;
}

const slotName = (ref: { publicationId: string; telegramChannelId: string }) =>
  `${ref.publicationId}:${ref.telegramChannelId}`;

/**
 * The form with the stored time put back for each given move and the stored
 * content for each publication with a given edit (one content per
 * publication: a repeat edits every channel again).
 */
export function restoreUnapplied(
  existing: StoredPlan,
  dto: CreateCrossPromotionPlanDto,
  unapplied: { moves?: UnsentSlotRef[]; edits?: UnsentSlotRef[] },
): CreateCrossPromotionPlanDto {
  const moves = new Set((unapplied.moves ?? []).map(slotName));
  const edits = new Set((unapplied.edits ?? []).map((ref) => ref.publicationId));
  if (!moves.size && !edits.size) return dto;
  const stored = new Map(
    publications(existing.publicationPost).map((item) => [item.id, item]),
  );
  return {
    ...dto,
    publicationPost: {
      ...dto.publicationPost,
      publisherPublications: publications(dto.publicationPost).map((item) => {
        const before = stored.get(item.id);
        if (!before) return item;
        return {
          ...item,
          post: edits.has(item.id) ? before.post : item.post,
          placements: item.placements.map(
            (slot): CrossPromotionChannelPlacementInput =>
              moves.has(slotName({ publicationId: item.id, ...slot }))
                ? (before.placements.find(
                    (old) => old.telegramChannelId === slot.telegramChannelId,
                  ) ?? slot)
                : slot,
          ),
        };
      }),
    },
  };
}
