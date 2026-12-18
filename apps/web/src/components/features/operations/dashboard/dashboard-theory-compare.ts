/**
 * Theory 2 (three channels, 500 admitted requests each). Rule, shown in UI:
 * 1. Only equal samples count: every channel admitted >= 500 requests
 *    (VP joined) and the largest sample is within 5% of the smallest.
 * 2. Winner = highest share of admitted subscribers that stayed
 *    (joined - left) / joined; a gap under 1 pp is a tie.
 * 3. Tie is broken by VP views per admitted request (gap under 5% = no winner).
 * Missing numbers are never treated as zero: status "incomplete".
 */
export const THEORY_SAMPLE = 500;
export const THEORY_CHANNEL_COUNT = 3;
const SAMPLE_TOLERANCE = 1.05;
const RETENTION_TIE = 0.01;
const VIEWS_TIE = 1.05;

export type TheoryChannelInput = {
  id: string;
  title: string;
  vpJoined: number | null;
  vpLeft: number | null;
  vpViews: number | null;
};

export type TheoryChannelRow = {
  id: string;
  title: string;
  admitted: number | null;
  kept: number | null;
  retention: number | null;
  viewsPerAdmitted: number | null;
};

export type TheoryComparison = {
  status: "incomplete" | "below-sample" | "unequal" | "ready";
  rows: TheoryChannelRow[];
  winnerId: string | null;
};

export function compareTheoryChannels(
  channels: TheoryChannelInput[],
): TheoryComparison {
  const rows = channels.map(
    ({ id, title, vpJoined, vpLeft, vpViews }): TheoryChannelRow => {
      const known = vpJoined != null && vpLeft != null;
      const kept = known ? vpJoined - vpLeft : null;
      return {
        id,
        title,
        admitted: vpJoined,
        kept,
        retention: kept != null && vpJoined! > 0 ? kept / vpJoined! : null,
        viewsPerAdmitted:
          vpViews != null && vpJoined ? vpViews / vpJoined : null,
      };
    },
  );
  const result = (status: TheoryComparison["status"]): TheoryComparison => ({
    status,
    rows,
    winnerId: null,
  });
  if (
    rows.length !== THEORY_CHANNEL_COUNT ||
    rows.some(
      (r) => r.retention == null || r.viewsPerAdmitted == null || !r.admitted,
    )
  )
    return result("incomplete");
  const sizes = rows.map((r) => r.admitted!);
  if (Math.min(...sizes) < THEORY_SAMPLE) return result("below-sample");
  if (Math.max(...sizes) > Math.min(...sizes) * SAMPLE_TOLERANCE)
    return result("unequal");
  const ranked = [...rows].sort((a, b) => b.retention! - a.retention!);
  const [first, second] = ranked;
  if (first.retention! - second.retention! >= RETENTION_TIE)
    return { status: "ready", rows, winnerId: first.id };
  const tied = ranked
    .filter((r) => first.retention! - r.retention! < RETENTION_TIE)
    .sort((a, b) => b.viewsPerAdmitted! - a.viewsPerAdmitted!);
  const winner =
    tied[0].viewsPerAdmitted! >= tied[1].viewsPerAdmitted! * VIEWS_TIE
      ? tied[0].id
      : null;
  return { status: "ready", rows, winnerId: winner };
}
