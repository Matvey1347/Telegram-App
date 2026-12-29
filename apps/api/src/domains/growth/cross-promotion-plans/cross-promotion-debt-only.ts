import type {
  CreateCrossPromotionPlanDto,
  ScheduleCrossPromotionPlanDto,
} from './dto';
import { hasPostContent } from './cross-promotion-post-content';

/** Recognize an explicit empty own side, never an old incomplete draft. */
export function isPartnerOnlyPlan(
  dto: Pick<
    CreateCrossPromotionPlanDto,
    'kind' | 'targets' | 'publicationPost'
  >,
) {
  const post = dto.publicationPost;
  return (
    dto.kind === 'DIRECT_MUTUAL' &&
    Boolean(post) &&
    Array.isArray(dto.targets) &&
    Array.isArray(post.publisherPublications) &&
    !post.publisherPublications.length &&
    Array.isArray(post.publisherPlacements) &&
    !post.publisherPlacements.length &&
    Array.isArray(post.partnerPublications) &&
    post.partnerPublications.length > 0 &&
    post.partnerPublications.every((publication) =>
      Boolean(
        publication &&
        hasPostContent(publication.post) &&
        publication.target?.inviteLinkId &&
        (publication.target.promoId || post.partnerPostSource === 'CUSTOM') &&
        dto.targets.some(
          (target) =>
            target &&
            target.telegramChannelId ===
              publication.target?.telegramChannelId &&
            (target.promoId ?? null) === (publication.target.promoId ?? null) &&
            target.inviteLinkId === publication.target.inviteLinkId,
        ),
      ),
    )
  );
}

/** Starting without own posts also requires a deliberately deferred own exit. */
export function isDebtOnlySchedule(dto: ScheduleCrossPromotionPlanDto) {
  return (
    isPartnerOnlyPlan(dto) &&
    Boolean(
      dto.pendingPlacements?.some(
        (item) =>
          item &&
          item.side === 'MINE' &&
          Array.isArray(item.placements) &&
          item.placements.length,
      ),
    )
  );
}
