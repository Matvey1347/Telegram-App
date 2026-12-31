import type {
  CreateCrossPromotionPlanDto,
  ScheduleCrossPromotionPlanDto,
} from './dto';
import { hasPostContent } from './cross-promotion-post-content';

/** Recognize an explicit empty own side; admission also checks every target. */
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
    (post.text == null || typeof post.text === 'string') &&
    !hasPostContent(post) &&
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
        Array.isArray(publication.placements) &&
        publication.placements.every(
          (placement) =>
            typeof placement?.scheduledAt === 'string' &&
            Number.isFinite(Date.parse(placement.scheduledAt)) &&
            (placement.deleteAt == null ||
              (typeof placement.deleteAt === 'string' &&
                Number.isFinite(Date.parse(placement.deleteAt)) &&
                Date.parse(placement.deleteAt) >
                  Date.parse(placement.scheduledAt))),
        ) &&
        (publication.post?.text == null ||
          typeof publication.post.text === 'string') &&
        hasPostContent(publication.post) &&
        publication.target?.inviteLinkId &&
        dto.targets.some(
          (target) =>
            target &&
            target.telegramChannelId ===
              publication.target?.telegramChannelId &&
            (target.clientId ?? null) ===
              (publication.target.clientId ?? null) &&
            (target.promoId ?? null) === (publication.target.promoId ?? null) &&
            target.inviteLinkId === publication.target.inviteLinkId &&
            (target.promoId ||
              post.partnerPostSource === 'CUSTOM' ||
              ((target.customPost?.text == null ||
                typeof target.customPost.text === 'string') &&
                hasPostContent(target.customPost))),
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
    ) &&
    dto.targets.every(
      (target) =>
        target &&
        (dto.publicationPost.partnerPublications?.some(
          (publication) =>
            publication.target?.telegramChannelId ===
              target.telegramChannelId &&
            (publication.target.clientId ?? null) ===
              (target.clientId ?? null) &&
            (publication.target.promoId ?? null) === (target.promoId ?? null) &&
            publication.target.inviteLinkId === target.inviteLinkId,
        ) ||
          dto.pendingPlacements?.some(
            (pending) =>
              pending &&
              pending.side === 'PARTNER' &&
              pending.targetChannelId === target.telegramChannelId &&
              dto.targets.filter(
                (item) =>
                  item && item.telegramChannelId === target.telegramChannelId,
              ).length === 1,
          )),
    )
  );
}
