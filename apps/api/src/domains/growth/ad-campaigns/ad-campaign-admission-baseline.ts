import {
  AdCampaignAdmissionBaselineMethod,
  AdCampaignAdmissionDataQuality,
} from '@prisma/client';

export type BaselinePostInput = {
  id: string;
  telegramMessageId: string;
  postDate: Date;
};

export type BaselineSnapshotInput = {
  collectedAt: Date;
  viewsCount: unknown;
  reactionsCount: unknown;
};

/** Already loaded data for one post: the snapshot the service picked (or null). */
export type BaselinePostSnapshot = {
  post: BaselinePostInput;
  snapshot: BaselineSnapshotInput | null;
  usedEarliestObserved: boolean;
};

function numberOrNull(value: unknown) {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function average(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Pure baseline computation over data the service already loaded.
 * No Prisma access: query set and order stay in the service.
 */
export function computeAdmissionBaseline(
  posts: BaselinePostInput[],
  loaded: BaselinePostSnapshot[],
) {
  if (!posts.length) {
    return {
      baselineSnapshotAt: null,
      baselineMethod: AdCampaignAdmissionBaselineMethod.UNAVAILABLE,
      trackedPosts: [],
      originalTrackedPostsCount: 0,
      baselineAvgViews: null,
      baselineAvgReactions: null,
      dataQuality: AdCampaignAdmissionDataQuality.INSUFFICIENT,
      dataQualityReason: 'no_eligible_posts',
    };
  }
  const trackedPosts: Array<{
    telegramPostId: string;
    telegramMessageId: string;
    postDate: Date;
    baselineSnapshotAt: Date;
    baselineViews: number | null;
    baselineReactions: number | null;
  }> = [];
  let usedEarliestObserved = false;
  for (const { post, snapshot, usedEarliestObserved: earliest } of loaded) {
    if (earliest) usedEarliestObserved = true;
    if (!snapshot) continue;
    trackedPosts.push({
      telegramPostId: post.id,
      telegramMessageId: post.telegramMessageId,
      postDate: post.postDate,
      baselineSnapshotAt: snapshot.collectedAt,
      baselineViews: snapshot.viewsCount as number | null,
      baselineReactions: snapshot.reactionsCount as number | null,
    });
  }
  if (!trackedPosts.length) {
    return {
      baselineSnapshotAt: null,
      baselineMethod: AdCampaignAdmissionBaselineMethod.UNAVAILABLE,
      trackedPosts: posts.map((post) => ({
        telegramPostId: post.id,
        telegramMessageId: post.telegramMessageId,
        postDate: post.postDate,
        baselineSnapshotAt: null,
        baselineViews: null,
        baselineReactions: null,
      })),
      originalTrackedPostsCount: posts.length,
      baselineAvgViews: null,
      baselineAvgReactions: null,
      dataQuality: AdCampaignAdmissionDataQuality.INSUFFICIENT,
      dataQualityReason: 'missing_pre_admission_post_metrics',
    };
  }
  const baselineViews = trackedPosts
    .map((post) => numberOrNull(post.baselineViews))
    .filter((value): value is number => value != null);
  const baselineReactions = trackedPosts
    .map((post) => numberOrNull(post.baselineReactions))
    .filter((value): value is number => value != null);
  const dataQuality =
    usedEarliestObserved || trackedPosts.length < posts.length
      ? AdCampaignAdmissionDataQuality.PARTIAL
      : AdCampaignAdmissionDataQuality.GOOD;
  const dataQualityReason = usedEarliestObserved
    ? 'using_earliest_observed_metrics'
    : trackedPosts.length < posts.length
      ? 'partial_tracked_post_set'
      : null;
  return {
    baselineSnapshotAt: trackedPosts
      .map((post) => post.baselineSnapshotAt)
      .sort((a, b) => b.getTime() - a.getTime())[0],
    baselineMethod: usedEarliestObserved
      ? AdCampaignAdmissionBaselineMethod.EARLIEST_OBSERVED
      : AdCampaignAdmissionBaselineMethod.PRE_ADMISSION,
    trackedPosts,
    originalTrackedPostsCount: posts.length,
    baselineAvgViews: baselineViews.length ? average(baselineViews) : null,
    baselineAvgReactions: baselineReactions.length
      ? average(baselineReactions)
      : null,
    dataQuality,
    dataQualityReason,
  };
}
