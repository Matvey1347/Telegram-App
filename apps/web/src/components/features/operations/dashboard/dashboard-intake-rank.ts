import type {
  DashboardIntakeChannel,
  DashboardIntakeWindow,
} from "@telegram-system/shared";

/**
 * Test 2 highlights (docs/dashboard/INTAKE_TEST.md): per window the leader of
 * each metric is the channel with the most views, the most reactions and the
 * fewest unsubscribes of the admitted. A tie has no leader. The overall leader
 * has the most metric wins; equal wins go to more views.
 */
export type IntakeWindowKey = "day1" | "day2" | "day3" | "week";
export type IntakeLeaders = {
  views: string | null;
  reactions: string | null;
  left: string | null;
  overall: string | null;
  /** At least one compared window is still running. */
  provisional: boolean;
};

function best(
  items: Array<{ id: string; value: number | null }>,
  direction: 1 | -1,
) {
  const known = items.filter(
    (i): i is { id: string; value: number } => i.value != null,
  );
  if (known.length < 2) return null;
  const sorted = [...known].sort((a, b) => direction * (b.value - a.value));
  return sorted[0].value === sorted[1].value ? null : sorted[0].id;
}

export function intakeLeaders(
  channels: DashboardIntakeChannel[],
  key: IntakeWindowKey,
): IntakeLeaders {
  const rows = channels
    .map((c) => ({ id: c.id, w: c[key] }))
    .filter((r): r is { id: string; w: DashboardIntakeWindow } => r.w != null);
  const views = best(
    rows.map((r) => ({ id: r.id, value: r.w.views })),
    1,
  );
  const reactions = best(
    rows.map((r) => ({ id: r.id, value: r.w.reactions })),
    1,
  );
  const left = best(
    rows.map((r) => ({ id: r.id, value: r.w.left })),
    -1,
  );
  const wins = new Map<string, number>();
  for (const id of [views, reactions, left])
    if (id) wins.set(id, (wins.get(id) ?? 0) + 1);
  const ranked = rows
    .map((r) => ({
      id: r.id,
      wins: wins.get(r.id) ?? 0,
      views: r.w.views ?? 0,
    }))
    .sort((a, b) => b.wins - a.wins || b.views - a.views);
  const overall =
    rows.length >= 2 &&
    ranked[0].wins > 0 &&
    (ranked[0].wins > ranked[1].wins || ranked[0].views > ranked[1].views)
      ? ranked[0].id
      : null;
  return {
    views,
    reactions,
    left,
    overall,
    provisional: rows.some((r) => !r.w.complete),
  };
}
