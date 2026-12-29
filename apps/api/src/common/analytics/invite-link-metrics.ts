function toCount(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Joins a link may credit to its campaign. Telegram admits at most memberLimit
 * people through a link, so anything above it is stale or pre-ad noise.
 */
export function creditedJoins(joined: number, memberLimit: number | null | undefined) {
  return memberLimit && memberLimit > 0 ? Math.min(joined, memberLimit) : joined;
}

export function inviteLinkJoinedSubscribers(
  link:
    | {
        joinedCount?: unknown;
        requestedCount?: unknown;
      }
    | null
    | undefined,
) {
  return toCount(link?.joinedCount);
}

export function sumInviteLinkJoinedSubscribers(
  links: Array<
    | {
        joinedCount?: unknown;
        requestedCount?: unknown;
      }
    | null
    | undefined
  >,
) {
  return links.reduce(
    (sum, link) => sum + inviteLinkJoinedSubscribers(link),
    0,
  );
}

export function inviteLinkAttributedSubscribers(
  link:
    | {
        joinedCount?: unknown;
        requestedCount?: unknown;
      }
    | null
    | undefined,
) {
  return inviteLinkJoinedSubscribers(link) + toCount(link?.requestedCount);
}

export function sumInviteLinkAttributedSubscribers(
  links: Array<
    | {
        joinedCount?: unknown;
        requestedCount?: unknown;
      }
    | null
    | undefined
  >,
) {
  return links.reduce(
    (sum, link) => sum + inviteLinkAttributedSubscribers(link),
    0,
  );
}
