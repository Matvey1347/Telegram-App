import { describe, expect, it } from "vitest";
import type { DashboardPostcardEvidence } from "@telegram-system/shared";
import {
  channelLeft,
  groupTheoryNetworks,
  summarizeTheoryChannels,
} from "./dashboard-theory-network";

type Channel = DashboardPostcardEvidence["channels"][number];

const ch = (id: string, over: Partial<Channel> = {}): Channel => ({
  id,
  title: id,
  isPostcard: true,
  startSubscribers: 1000,
  endSubscribers: 1100,
  botJoined: 0,
  botLeft: 0,
  vpJoined: 300,
  vpLeft: 50,
  vpRequests: 320,
  vpViews: 9000,
  funnel: {
    change: 100,
    vpRemaining: 250,
    naturalChange: -150,
    viewsToRequests: null,
    requestsToRemaining: null,
    viewsToRemaining: null,
    vpLeftShare: null,
  },
  ...over,
});

describe("summarizeTheoryChannels", () => {
  it("sums start, natural drift, requests and end; plus when the grid grew", () => {
    const s = summarizeTheoryChannels([ch("A"), ch("B")]);
    expect(s).toMatchObject({
      start: 2000,
      end: 2200,
      naturalChange: -300,
      requests: 640,
      change: 200,
      verdict: "plus",
    });
  });

  it("keeps the sign of natural change: positive when the grid grew on its own", () => {
    const grown = ch("A", {
      funnel: { ...ch("A").funnel, naturalChange: 40 },
    });
    expect(summarizeTheoryChannels([grown]).naturalChange).toBe(40);
  });

  it("is minus when the grid shrank even with VP inflow", () => {
    const s = summarizeTheoryChannels([
      ch("A", { endSubscribers: 900 }),
      ch("B", { endSubscribers: 1050 }),
    ]);
    expect(s.change).toBe(-50);
    expect(s.verdict).toBe("minus");
  });

  it("never guesses: a missing channel number makes the total and verdict unknown", () => {
    const s = summarizeTheoryChannels([
      ch("A"),
      ch("B", { endSubscribers: null }),
    ]);
    expect(s.end).toBeNull();
    expect(s.change).toBeNull();
    expect(s.verdict).toBe("unknown");
    expect(s.start).toBe(2000);
  });

  it("is unknown for an empty grid", () => {
    expect(summarizeTheoryChannels([]).verdict).toBe("unknown");
  });
});

describe("departures without VP leavers", () => {
  it("botLeft 120, vpLeft 40 gives 80", () => {
    expect(channelLeft(ch("A", { botLeft: 120, vpLeft: 40 }))).toBe(80);
  });
  it("unknown botLeft is no data, never zero", () => {
    expect(channelLeft(ch("A", { botLeft: null }))).toBeNull();
    expect(summarizeTheoryChannels([ch("A", { botLeft: null })]).left).toBeNull();
  });
  it("never negative and falls back to botLeft without vpLeft", () => {
    expect(channelLeft(ch("A", { botLeft: 10, vpLeft: 40 }))).toBe(0);
    expect(channelLeft(ch("A", { botLeft: 10, vpLeft: null }))).toBe(10);
  });
  it("sums the grid from channels", () => {
    const s = summarizeTheoryChannels([
      ch("A", { departures: 157, botLeft: 120, vpLeft: 40 }),
      ch("B", { departures: 35, botLeft: 30, vpLeft: 10 }),
    ]);
    expect(s.left).toBe(100);
    expect(s.departures).toBe(192);
  });
});

describe("groupTheoryNetworks", () => {
  const channels = [ch("A"), ch("B"), ch("C", { isPostcard: false })];

  it("uses every member of Листівки even without a postcard posting profile", () => {
    const groups = groupTheoryNetworks(channels, [
      { id: "n1", name: "Листівки", channels: [{ id: "A" }, { id: "B" }, { id: "C" }] },
      { id: "n2", name: "Другая", channels: [{ id: "C" }] },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].channels.map((c) => c.id)).toEqual(["A", "B", "C"]);
    expect(summarizeTheoryChannels(groups[0].channels).requests).toBe(960);
  });

  it("shows only the Листовки grid, never All or VP", () => {
    const all = [{ id: "A" }, { id: "B" }];
    const groups = groupTheoryNetworks(channels, [
      { id: "all", name: "All", channels: all },
      { id: "vp", name: "VP", channels: all },
      { id: "n1", name: "Листовки", channels: all },
    ]);
    expect(groups.map((g) => g.id)).toEqual(["n1"]);
  });

  it("shows nothing when there is no Листовки grid", () => {
    expect(groupTheoryNetworks(channels, [])).toEqual([]);
  });
});
