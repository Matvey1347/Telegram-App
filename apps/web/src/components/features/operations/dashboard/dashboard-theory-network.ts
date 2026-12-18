import type { DashboardPostcardEvidence } from "@telegram-system/shared";

/**
 * Test 1 summary for a grid ("сетка") of postcard channels. Reuses the
 * per-channel numbers of the postcard funnel (tasks 106/107); never guesses:
 * one missing channel value makes that total null.
 *
 * - start / end: subscribers at period start / end.
 * - naturalChange: signed net change (end - start - VP joiners who stayed), not a count of departures: no total-departure data per channel exists, so VP leavers never
 *   count as natural departures.
 * - requests: VP requests made in the period.
 * - change = end - start; verdict "plus" when the grid grew after VP.
 */
export type TheoryNetworkSummary = {
  start: number | null;
  end: number | null;
  /** Departures excluding people VP admitted: botLeft - vpLeft per channel. */
  left: number | null;
  naturalChange: number | null;
  requests: number | null;
  change: number | null;
  verdict: "plus" | "minus" | "unknown";
};

type Channel = DashboardPostcardEvidence["channels"][number];

function total(values: Array<number | null>): number | null {
  if (!values.length || values.some((value) => value == null)) return null;
  return (values as number[]).reduce((sum, value) => sum + value, 0);
}

/**
 * Departures without VP leavers. Clamped at 0: the two sources are counted
 * separately, so a lagging bot count must not produce a negative departure.
 * Unknown vpLeft falls back to plain botLeft; unknown botLeft stays null.
 */
export function channelLeft(channel: Channel): number | null {
  if (channel.botLeft == null) return null;
  return Math.max(0, channel.botLeft - (channel.vpLeft ?? 0));
}

export function summarizeTheoryChannels(
  channels: Channel[],
): TheoryNetworkSummary {
  const start = total(channels.map((c) => c.startSubscribers));
  const end = total(channels.map((c) => c.endSubscribers));
  const change = start == null || end == null ? null : end - start;
  return {
    start,
    end,
    left: total(channels.map(channelLeft)),
    naturalChange: total(channels.map((c) => c.funnel.naturalChange)),
    requests: total(channels.map((c) => c.vpRequests)),
    change,
    verdict: change == null ? "unknown" : change >= 0 ? "plus" : "minus",
  };
}

export type TheoryNetworkGroup = {
  id: string | null;
  name: string | null;
  channels: Channel[];
};

/** Postcard channels grouped by their networks; one fallback grid otherwise. */
export function groupTheoryNetworks(
  channels: Channel[],
  networks: Array<{ id: string; name: string; channels: Array<{ id: string }> }>,
): TheoryNetworkGroup[] {
  const postcards = channels.filter((channel) => channel.isPostcard);
  const groups = networks
    .map((network) => ({
      id: network.id,
      name: network.name,
      channels: postcards.filter((channel) =>
        network.channels.some((member) => member.id === channel.id),
      ),
    }))
    .filter((group) => group.channels.length > 0);
  if (groups.length) return groups;
  return postcards.length
    ? [{ id: null, name: null, channels: postcards }]
    : [];
}
