import type { DashboardComparisonMetrics } from "@telegram-system/shared";

/** Single table: metric -> direction of change that is good for the owner.
 * "unsubscribed" is stored as a non-positive number (departures), so a rising
 * value (closer to zero) means fewer unsubscribes, which is good. */
export const METRIC_GOOD_DIRECTION: Record<
  keyof DashboardComparisonMetrics,
  "up" | "down"
> = {
  earned: "up",
  unsubscribed: "up",
  reach24: "up",
  reach48: "up",
  reach72: "up",
  requestPrice: "down",
  breakEvenInvestment: "down",
};

export type DeltaTone = "good" | "bad" | "neutral";

export function deltaTone(
  key: keyof DashboardComparisonMetrics,
  delta: number,
): DeltaTone {
  if (delta === 0) return "neutral";
  return (delta > 0) === (METRIC_GOOD_DIRECTION[key] === "up")
    ? "good"
    : "bad";
}

/** Text colours with contrast >= 4.5:1 on the dark table background. */
export function toneClass(tone: DeltaTone): string {
  return tone === "good"
    ? "text-emerald-300"
    : tone === "bad"
      ? "text-rose-300"
      : "text-neutral-400";
}

export function directionHint(
  key: keyof DashboardComparisonMetrics,
  ru: boolean,
): string {
  const lower = METRIC_GOOD_DIRECTION[key] === "down";
  if (key === "unsubscribed")
    return ru
      ? "Отписки: меньше уходов — лучше (зелёный)"
      : "Unsubscribes: fewer departures is better (green)";
  return lower
    ? ru
      ? "Меньше — лучше: рост красный, падение зелёный"
      : "Lower is better: a rise is red, a fall is green"
    : ru
      ? "Больше — лучше: рост зелёный, падение красный"
      : "Higher is better: a rise is green, a fall is red";
}
