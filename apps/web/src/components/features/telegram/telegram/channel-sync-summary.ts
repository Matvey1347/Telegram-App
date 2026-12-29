import type { UiText } from "@/i18n/ui-text";
import { formatStatsPeriod } from "./telegram-channel-graphs";

function toNumber(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** What a channel sync brought, one sentence per part. The API answer is loosely typed. */
export function channelSyncSentences(result: any, tx: UiText) {
  const historical = result?.historical || {};
  const publicInfo = result?.publicInfo || {};
  const stats = result?.channelStatsSync || {};
  const added = toNumber(historical.imported);
  const updated = toNumber(historical.updated);
  const rows = toNumber(historical.postsUpdated);
  const metrics = toNumber(result?.postsMetricsSync?.syncedPosts);
  const older = toNumber(result?.olderPostsBackfill?.syncedPosts);
  const points = toNumber(stats.pointsUpserted);
  const snapshot = stats.snapshot?.normalizedStats;
  const period = formatStatsPeriod(snapshot?.period, snapshot?.graphs);

  const info = publicInfo.updated
    ? publicInfo.subscribersCount != null
      ? tx("Channel info: refreshed, {count} subscribers.", { count: toNumber(publicInfo.subscribersCount).toLocaleString() })
      : tx("Channel info: refreshed.")
    : publicInfo.reason
      ? tx("Channel info: not updated ({reason}).", { reason: publicInfo.reason })
      : tx("Channel info: refreshed.");
  const links = added || updated
    ? tx("Invite links: added {added}, updated {updated}.", { added, updated })
    : tx("Invite links: no new or changed links.");
  const missingLinks = historical.inviteLinksScope === "PARTIAL_ADMINS"
    ? tx("Invite links fetched {fetched} of {expected} expected, missing {missing}.", {
        fetched: toNumber(historical.inviteLinksFetchedTotal),
        expected: toNumber(historical.inviteLinksExpectedTotal),
        missing: toNumber(historical.inviteLinksMissingTotal),
      })
    : null;
  const posts = rows || metrics || older
    ? tx("Posts: refreshed {metrics} post metrics, backfilled {older} older posts, and {rows} daily rows.", { metrics, older, rows })
    : tx("Posts: no post updates returned.");
  const analytics = stats.success
    ? period !== "-"
      ? tx("Analytics: loaded {points} chart points for {period}.", { points, period })
      : tx("Analytics: loaded {points} chart points.", { points })
    : snapshot?.status
      ? tx("Analytics: not updated ({reason}).", { reason: snapshot.status })
      : tx("Analytics: not updated.");
  return { info, links, missingLinks, posts, analytics };
}
