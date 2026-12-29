import type { TelegramChannelSyncOutcome } from "@telegram-system/shared";
import type { UiText } from "@/i18n/ui-text";
import { formatStatsPeriod } from "./telegram-channel-graphs";

function toNumber(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** What a channel sync brought, one sentence per part. */
function channelSyncSentences(result: TelegramChannelSyncOutcome, tx: UiText) {
  const { historical, publicInfo, channelStatsSync: stats } = result;
  const added = toNumber(historical.imported);
  const updated = toNumber(historical.updated);
  const rows = toNumber(historical.postsUpdated);
  const metrics = toNumber(result.postsMetricsSync.syncedPosts);
  const older = toNumber(result.olderPostsBackfill.syncedPosts);
  const points = toNumber(stats.pointsUpserted);
  const snapshot = stats.snapshot?.normalizedStats;
  const period = formatStatsPeriod(snapshot?.period);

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

export function summarizeSync(result: TelegramChannelSyncOutcome, tx: UiText) {
  const count = (status: string) =>
    result.steps.filter((step) => step.status === status).length;
  const failed = count("failed");
  const skipped = count("skipped");
  const { info, links, missingLinks, posts, analytics } = channelSyncSentences(result, tx);
  const statusText =
    result.status === "partial"
      ? tx("Sync completed partially.")
      : result.status === "failed"
        ? tx("Sync failed.")
        : tx("Sync completed.");
  const managedPosts = result.managedPosts
    ? tx("Managed posts: refreshed {count}.", { count: result.managedPosts })
    : tx("Managed posts: no changes returned.");
  const notes = [
    missingLinks,
    failed ? tx("Failed steps: {count}.", { count: failed }) : null,
    skipped ? tx("Skipped steps: {count}.", { count: skipped }) : null,
  ]
    .filter(Boolean)
    .join(" ");
  return [statusText, info, links, posts, analytics, managedPosts, notes].filter(Boolean).join("\n");
}
