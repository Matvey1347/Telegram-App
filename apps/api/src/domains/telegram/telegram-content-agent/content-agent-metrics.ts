export const DAY = 24 * 60 * 60_000;
export const PERIOD_DAYS = 28;
/** Younger posts are still collecting views, so they are not compared. */
/** A median of fewer posts, or of less than half of them, is chance, not a level. */
export const MIN_MEASURED = 4;
export const MATURE_MS = 2 * DAY;

export type AgentPost = {
  messageId: number;
  text: string;
  postDate: Date;
  views: number | null;
  reactions: number;
  forwards: number;
  comments: number;
  /** All comments by today: which posts to read, never a part of the score. */
  commentsNow: number;
  rubricId: string | null;
  /** When the draft was written; a post tests only the rubric text it was written from. */
  draftedAt: Date | null;
};
export type AgentRubric = {
  id: string;
  name: string;
  emoji: string;
  description: string;
  goal: string;
  sphereId: string | null;
  lengthIds: string[];
};
export type PeriodStats = {
  posts: number;
  medianViews: number | null;
  reactionsPer1k: number | null;
  forwardsPer1k: number | null;
  commentsPer1k: number | null;
};
export type ScoredPost = AgentPost & {
  views: number;
  relativeViews: number;
  relativeResponse: number;
  score: number;
};
export type RubricStats = { posts: number; score: number | null };

export function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

const seen = (posts: AgentPost[]) =>
  posts.filter((post): post is AgentPost & { views: number } =>
    Boolean(post.views && post.views > 0),
  );
/** Forwards and comments take more effort than a tap on a reaction. */
const response = (post: AgentPost & { views: number }) =>
  (post.reactions + 2 * post.forwards + 2 * post.comments) / post.views;

/** Posts that had time to be read, of the last four weeks and of the four weeks before. */
export function splitPeriods(posts: AgentPost[], now: Date) {
  const end = now.getTime() - MATURE_MS;
  const start = end - PERIOD_DAYS * DAY;
  const between = (from: number, to: number) =>
    posts.filter(({ postDate }) => {
      const time = postDate.getTime();
      return time > from && time <= to;
    });
  return {
    current: between(start, end),
    previous: between(start - PERIOD_DAYS * DAY, start),
  };
}

export function periodStats(posts: AgentPost[]): PeriodStats {
  const viewed = seen(posts);
  const views = viewed.reduce((sum, post) => sum + post.views, 0);
  const per1k = (pick: (post: AgentPost) => number) =>
    views
      ? (viewed.reduce((sum, post) => sum + pick(post), 0) / views) * 1000
      : null;
  return {
    posts: posts.length,
    medianViews:
      viewed.length < Math.max(MIN_MEASURED, posts.length / 2)
        ? null
        : median(viewed.map((post) => post.views)),
    reactionsPer1k: per1k((post) => post.reactions),
    forwardsPer1k: per1k((post) => post.forwards),
    commentsPer1k: per1k((post) => post.comments),
  };
}

/**
 * 1 is a usual post of this channel. Views weigh more than the response and the
 * response is capped, so a format that only collects taps cannot win by itself.
 */
export function scorePosts(posts: AgentPost[]): ScoredPost[] {
  const viewed = seen(posts);
  const usualViews = median(viewed.map((post) => post.views)) ?? 0;
  const usualResponse = median(viewed.map(response)) ?? 0;
  return viewed.map((post) => {
    const relativeViews = usualViews ? post.views / usualViews : 1;
    const relativeResponse = usualResponse
      ? Math.min(2, response(post) / usualResponse)
      : 1;
    return {
      ...post,
      relativeViews,
      relativeResponse,
      score: 0.6 * Math.min(2, relativeViews) + 0.4 * relativeResponse,
    };
  });
}

export function rubricStats(scored: ScoredPost[]) {
  const byRubric = new Map<string, number[]>();
  for (const { rubricId, score } of scored)
    if (rubricId)
      byRubric.set(rubricId, [...(byRubric.get(rubricId) ?? []), score]);
  return new Map<string, RubricStats>(
    [...byRubric].map(([id, scores]) => [
      id,
      { posts: scores.length, score: median(scores) },
    ]),
  );
}

export const TEST_MIN_POSTS = 4;
export const TEST_MAX_DAYS = 42;
export type TestVerdict = {
  decision: 'KEEP' | 'EXTEND' | 'REVERT';
  posts: number;
  score: number | null;
};

/** How a running test ends. Few posts are never a reason to judge early. */
export function testVerdict(
  posts: ScoredPost[],
  startedAt: Date,
  now: Date,
): TestVerdict {
  const score = median(posts.map((post) => post.score));
  const over = now.getTime() - startedAt.getTime() >= TEST_MAX_DAYS * DAY;
  const result = (decision: TestVerdict['decision']) => ({
    decision,
    posts: posts.length,
    score,
  });
  if (score === null || posts.length < TEST_MIN_POSTS)
    return result(over ? 'REVERT' : 'EXTEND');
  if (score >= 1) return result('KEEP');
  if (score <= 0.8) return result('REVERT');
  return result(over ? (score >= 0.9 ? 'KEEP' : 'REVERT') : 'EXTEND');
}
