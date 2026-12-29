import { BadRequestException } from '@nestjs/common';
import type {
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
} from '@telegram-system/shared';
import { normalizePlanIds } from './cross-promotion-plan-input';
import { renamePlansLinks } from './cross-promotion-placement-binding';

type CounterBaseline = {
  inviteLinkId: string;
  joinedCount: number;
  requestedCount: number;
};
type SubscriberBaseline = {
  telegramChannelId: string;
  subscribersCount: number | null;
};

/** The stored plan fields a historical merge reads. */
export type MergeablePlan = {
  id: string;
  kind: string;
  status: string;
  advertiserId: string | null;
  scheduledAt: Date;
  trackingEndsAt: Date | null;
  publisherChannelIds: string[];
  partnerChannelIds: string[];
  targets: unknown;
  publicationPost: unknown;
  placementPostIds: unknown;
  baselineTargetCounters: unknown;
  baselinePublisherSubscribers: unknown;
};

const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

const uniqueBy = <T>(items: T[], key: (item: T) => string) => [
  ...new Map(items.map((item) => [key(item), item])).values(),
];

/** Preserve repeats inside a plan while matching equivalent rows across plans. */
function mergeTargets(target: MergeablePlan, source: MergeablePlan) {
  const first = json<CrossPromotionTargetInput[]>(target.targets, []);
  const second = json<CrossPromotionTargetInput[]>(source.targets, []);
  const signature = (item: CrossPromotionTargetInput, plan: MergeablePlan) => {
    const post = plan.publicationPost as CrossPromotionPlacementPost;
    const publication = post.partnerPublications?.find(
      ({ target: candidate }) =>
        (!item.clientId || candidate?.clientId === item.clientId) &&
        candidate?.telegramChannelId === item.telegramChannelId &&
        candidate?.inviteLinkId === item.inviteLinkId &&
        (candidate?.promoId ?? null) === (item.promoId ?? null),
    );
    return JSON.stringify([
      item.telegramChannelId,
      item.promoId ?? null,
      item.inviteLinkId,
      item.customPost ??
        publication?.post ??
        (post.partnerPostSource === 'CUSTOM'
          ? post.partnerPublicationPost
          : null) ??
        null,
    ]);
  };
  const counts = new Map<string, number>();
  for (const item of first) {
    const key = signature(item, target);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [
    ...first,
    ...second.filter((item) => {
      const key = signature(item, source),
        remaining = counts.get(key) ?? 0;
      if (!remaining) return true;
      counts.set(key, remaining - 1);
      return false;
    }),
  ];
}

/** Only past, live direct exchanges of one CRM partner may be combined. */
export function assertHistoricalMergeable(
  target: MergeablePlan,
  source: MergeablePlan,
  now = Date.now(),
) {
  if (
    target.kind !== 'DIRECT_MUTUAL' ||
    source.kind !== 'DIRECT_MUTUAL' ||
    target.status === 'CANCELLED' ||
    source.status === 'CANCELLED' ||
    target.scheduledAt.getTime() > now ||
    source.scheduledAt.getTime() > now ||
    !target.advertiserId ||
    target.advertiserId !== source.advertiserId
  ) {
    throw new BadRequestException(
      'Only historical direct exchanges with the same CRM partner can be combined',
    );
  }
}

const publicationItems = (
  planId: string,
  post: CrossPromotionPlacementPost,
  side: 'publisherPublications' | 'partnerPublications',
  placements: 'publisherPlacements' | 'partnerPlacements',
) => {
  const items = post[side];
  if (items?.length) {
    return items.map((item, index) => ({
      ...item,
      id: `${planId}:${item.id || index + 1}`,
    }));
  }
  const fallbackPost =
    side === 'publisherPublications' ? post : post.partnerPublicationPost;
  const fallbackPlacements = post[placements] ?? [];
  return fallbackPost && fallbackPlacements.length
    ? [
        {
          id: `${planId}:${side}:1`,
          post: fallbackPost,
          placements: fallbackPlacements,
        },
      ]
    : [];
};

/** The fields of the merged target plan; pure, no I/O. */
export function combineHistoricalPlans(
  target: MergeablePlan,
  source: MergeablePlan,
) {
  const targetPost = target.publicationPost as CrossPromotionPlacementPost;
  const sourcePost = source.publicationPost as CrossPromotionPlacementPost;
  const publisher = [
    ...publicationItems(
      target.id,
      targetPost,
      'publisherPublications',
      'publisherPlacements',
    ),
    ...publicationItems(
      source.id,
      sourcePost,
      'publisherPublications',
      'publisherPlacements',
    ),
  ];
  const partner = [
    ...publicationItems(
      target.id,
      targetPost,
      'partnerPublications',
      'partnerPlacements',
    ),
    ...publicationItems(
      source.id,
      sourcePost,
      'partnerPublications',
      'partnerPlacements',
    ),
  ];
  const [targetPlacements, sourcePlacements] = renamePlansLinks([
    target,
    source,
  ]);
  const publicationPost: CrossPromotionPlacementPost = {
    ...targetPost,
    publisherPublications: publisher,
    partnerPublications: partner,
    publisherPlacements: publisher.flatMap((item) => item.placements),
    partnerPlacements: partner.flatMap((item) => item.placements),
  };
  const ends = [target.trackingEndsAt, source.trackingEndsAt].filter(
    (value): value is Date => Boolean(value),
  );
  return {
    publisherChannelIds: normalizePlanIds([
      ...target.publisherChannelIds,
      ...source.publisherChannelIds,
    ]),
    partnerChannelIds: normalizePlanIds([
      ...target.partnerChannelIds,
      ...source.partnerChannelIds,
    ]),
    targets: mergeTargets(target, source),
    publicationPost,
    placementPostIds: uniqueBy(
      [...targetPlacements, ...sourcePlacements],
      (item) => item.managedPostId,
    ),
    baselineTargetCounters: uniqueBy(
      [
        ...json<CounterBaseline[]>(target.baselineTargetCounters, []),
        ...json<CounterBaseline[]>(source.baselineTargetCounters, []),
      ],
      (item) => item.inviteLinkId,
    ),
    baselinePublisherSubscribers: uniqueBy(
      [
        ...json<SubscriberBaseline[]>(target.baselinePublisherSubscribers, []),
        ...json<SubscriberBaseline[]>(source.baselinePublisherSubscribers, []),
      ],
      (item) => item.telegramChannelId,
    ),
    scheduledAt: new Date(
      Math.min(target.scheduledAt.getTime(), source.scheduledAt.getTime()),
    ),
    trackingEndsAt: ends.length
      ? new Date(Math.max(...ends.map((value) => value.getTime())))
      : null,
    status: 'COMPLETED' as const,
    nextDueAt: null,
    lastError: null,
  };
}
