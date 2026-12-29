import type { PrismaService } from '../../../prisma/prisma.service';
import { readCrossPromotionPosts } from './dashboard-vp-plan-posts';

// Match the existing dashboard evidence freshness window.
const TOLERANCE = 48 * 60 * 60 * 1000;
// A sample up to six hours before a boundary is considered timely. This is a
// reporting threshold, not a claim about the configured sync interval.
const TIMELY = 6 * 60 * 60 * 1000;
type Snapshot = {
  telegramPostId: string;
  collectedAt: Date;
  viewsCount: number | null;
};

type Post = {
  publishedAt: Date;
  end: Date;
  deleted: boolean;
  /** Published, but its Telegram post is unknown: only part of the total. */
  missing?: boolean;
  /** Channels of the request this post advertised. */
  advertised: Set<string>;
};
export type VpViewsReport = {
  views: number | null;
  estimated: boolean;
  estimatedAgeHours: number | null;
  postsCounted: number | null;
  postsTotal: number | null;
  reason: string | null;
};

const missing = (reason: string): VpViewsReport => ({
  views: null,
  estimated: false,
  estimatedAgeHours: null,
  postsCounted: null,
  postsTotal: null,
  reason,
});

/** VP views of the period over all the channels; each post counts once. */
export async function readVpPeriodViews(
  ...args: Parameters<typeof readFacts>
): Promise<VpViewsReport> {
  const { posts, snapshots } = await readFacts(...args);
  const [, , , from, , now] = args;
  return sumViews(posts, snapshots, from, now);
}

/**
 * The same report for every channel, over the posts that advertised it. The
 * number of queries does not depend on the number of channels.
 */
export async function readVpViewsByChannel(
  ...args: Parameters<typeof readFacts>
): Promise<Map<string, VpViewsReport>> {
  const { posts, snapshots } = await readFacts(...args);
  const [, , channelIds, from, , now] = args;
  return new Map(
    channelIds.map((id) => [
      id,
      sumViews(
        new Map([...posts].filter(([, post]) => post.advertised.has(id))),
        snapshots,
        from,
        now,
      ),
    ]),
  );
}

async function readFacts(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
  from: Date,
  to: Date,
  now: Date,
) {
  const posts = new Map<string, Post>();
  const byPost = new Map<string, Snapshot[]>();
  const facts = { posts, snapshots: byPost };
  if (!channelIds.length || from > to) return facts;
  const deliveries = await prisma.mutualPromotionPostDelivery.findMany({
    where: {
      workspaceId,
      status: { in: ['PUBLISHED', 'DELETING', 'DELETED'] },
      publishedAt: { lte: to },
      OR: [{ deletedAt: null }, { deletedAt: { gte: from } }],
      folderPost: {
        folder: {
          participants: {
            some: { workspaceId, telegramChannelId: { in: channelIds } },
          },
        },
      },
    },
    select: {
      publishedAt: true,
      deletedAt: true,
      telegramChannelId: true,
      managedPost: {
        select: { id: true, telegramPost: { select: { id: true } } },
      },
      folderPost: {
        select: {
          folder: {
            select: {
              participants: {
                where: { workspaceId },
                select: { telegramChannelId: true },
              },
            },
          },
        },
      },
    },
  });
  // One post can be known to several folders and plans: it stays one post that
  // advertised all of their channels.
  const add = (id: string, post: Post) => {
    const known = posts.get(id);
    if (!known) posts.set(id, post);
    else post.advertised.forEach((channel) => known.advertised.add(channel));
  };
  // A published post without a Telegram post is one more post with no data:
  // it goes into the total, never into the counted sum.
  const addUnavailable = (key: string, advertised: Set<string>) =>
    add(`missing:${key}`, {
      publishedAt: from,
      end: to,
      deleted: false,
      missing: true,
      advertised,
    });
  for (const [index, delivery] of deliveries.entries()) {
    const advertised = new Set(
      delivery.folderPost.folder.participants
        .map(({ telegramChannelId }) => telegramChannelId)
        .filter(
          (id) => channelIds.includes(id) && id !== delivery.telegramChannelId,
        ),
    );
    if (!advertised.size) continue;
    if (!delivery.managedPost?.telegramPost || !delivery.publishedAt) {
      addUnavailable(
        delivery.managedPost?.id ?? `delivery-${index}`,
        advertised,
      );
      continue;
    }
    const id = delivery.managedPost.telegramPost.id;
    const end =
      delivery.deletedAt && delivery.deletedAt < to ? delivery.deletedAt : to;
    add(id, {
      publishedAt: delivery.publishedAt,
      end,
      deleted: delivery.deletedAt != null && delivery.deletedAt <= to,
      advertised,
    });
  }
  // Direct mutual plans are the current VP; the folders above are the old one.
  // A post known to both is counted once (same Telegram post id).
  for (const managed of await readCrossPromotionPosts(
    prisma,
    workspaceId,
    channelIds,
    from,
    to,
  )) {
    if (!managed.telegramPost || !managed.publishedAt) {
      addUnavailable(managed.id, managed.advertised);
      continue;
    }
    // Only an actual removal ends the post; a planned or failed one does not.
    const removedAt =
      managed.telegramRemoteStatus === 'AUTO_DELETED' ? managed.deleteAt : null;
    add(managed.telegramPost.id, {
      publishedAt: managed.publishedAt,
      end: removedAt && removedAt < to ? removedAt : to,
      deleted: removedAt != null && removedAt <= to,
      advertised: managed.advertised,
    });
  }
  if (!posts.size) return facts;
  const boundaries = [from, ...Array.from(posts.values(), (post) => post.end)];
  const ranges = boundaries
    .map((date) => ({
      start: +date - TOLERANCE,
      end: Math.min(+date + TOLERANCE, +now),
    }))
    .sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end)
      previous.end = Math.max(previous.end, range.end);
    else merged.push(range);
  }
  const windows = merged.map(({ start, end }) => ({
    collectedAt: { gte: new Date(start), lte: new Date(end) },
  }));
  const snapshots = await prisma.telegramPostMetricSnapshot.findMany({
    where: {
      telegramPostId: {
        in: [...posts.keys()].filter((id) => !posts.get(id)?.missing),
      },
      telegramPost: { workspaceId },
      viewsCount: { not: null },
      OR: windows,
    },
    select: { telegramPostId: true, collectedAt: true, viewsCount: true },
  });
  for (const snapshot of snapshots) {
    const rows = byPost.get(snapshot.telegramPostId) ?? [];
    rows.push(snapshot);
    byPost.set(snapshot.telegramPostId, rows);
  }
  return facts;
}

function sumViews(
  posts: Map<string, Post>,
  byPost: Map<string, Snapshot[]>,
  from: Date,
  now: Date,
): VpViewsReport {
  if (!posts.size) return missing('no_posts');
  const pick = (
    rows: Snapshot[],
    boundary: Date,
    publishedAt: Date,
    lastValid: Date,
  ) => {
    const nearby = rows.filter(
      (row) =>
        row.viewsCount != null &&
        row.collectedAt >= publishedAt &&
        Math.abs(+row.collectedAt - +boundary) <= TOLERANCE &&
        row.collectedAt <= lastValid,
    );
    const before = nearby
      .filter((row) => row.collectedAt <= boundary)
      .sort((a, b) => +b.collectedAt - +a.collectedAt)[0];
    return before ?? nearby.sort((a, b) => +a.collectedAt - +b.collectedAt)[0];
  };
  let views = 0;
  let counted = 0;
  let reason: 'snapshot_after_boundary' | 'snapshot_before_boundary' | null =
    null;
  let estimatedAgeHours: number | null = null;
  const mark = (snapshot: Snapshot | undefined, boundary: Date) => {
    if (!snapshot) return;
    const offset = +snapshot.collectedAt - +boundary;
    const next =
      offset > 0
        ? 'snapshot_after_boundary'
        : offset < -TIMELY
          ? 'snapshot_before_boundary'
          : null;
    if (!next || (reason === 'snapshot_after_boundary' && next !== reason))
      return;
    const hours = Math.ceil(Math.abs(offset) / 3_600_000);
    estimatedAgeHours =
      reason === next ? Math.max(estimatedAgeHours ?? 0, hours) : hours;
    reason = next;
  };
  for (const [id, post] of posts) {
    if (post.missing) continue;
    const rows = byPost.get(id) ?? [];
    const lastValid = post.deleted ? post.end : now;
    const opening =
      post.publishedAt >= from
        ? undefined
        : pick(rows, from, post.publishedAt, lastValid);
    const closing = pick(rows, post.end, post.publishedAt, lastValid);
    // A post without usable snapshots is left out of the sum and counted as
    // missing; the caller sees counted < total and must not call it complete.
    if (!closing || (post.publishedAt < from && !opening)) continue;
    const delta = Number(closing.viewsCount) - Number(opening?.viewsCount ?? 0);
    if (delta < 0) return missing('inconsistent_snapshots');
    views += delta;
    counted += 1;
    mark(closing, post.end);
    mark(opening, from);
  }
  if (!counted)
    return {
      ...missing('missing_snapshots'),
      postsCounted: 0,
      postsTotal: posts.size,
    };
  return {
    views,
    postsCounted: counted,
    postsTotal: posts.size,
    estimated: reason != null,
    estimatedAgeHours,
    reason,
  };
}
