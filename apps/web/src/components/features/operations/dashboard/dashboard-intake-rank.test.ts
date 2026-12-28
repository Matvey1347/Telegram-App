import { describe, expect, it } from "vitest";
import type {
  DashboardIntakeChannel,
  DashboardIntakeWindow,
} from "@telegram-system/shared";
import { intakeLeaders } from "./dashboard-intake-rank";

const win = (
  views: number | null,
  reactions: number | null,
  left: number,
  complete = true,
): DashboardIntakeWindow => ({
  complete, posts: 3, views, reactions, left, accepted: 100, remaining: 100 - left, totalLeft: left,
});
const ch = (
  id: string,
  day1: DashboardIntakeWindow | null,
  week: DashboardIntakeWindow | null = null,
): DashboardIntakeChannel => ({
  id,
  title: id,
  avatarPresentation: null,
  admitted: 100,
  dataComplete: true,
  firstAt: day1 ? "2026-12-01T00:00:00.000Z" : null,
  reachedAt: day1 ? "2026-12-01T00:00:00.000Z" : null,
  day1,
  day2: null,
  day3: null,
  week,
});

describe("intakeLeaders", () => {
  it("picks the leader of every metric and the overall winner by wins", () => {
    const r = intakeLeaders(
      [
        ch("A", win(900, 30, 40)),
        ch("B", win(1000, 20, 10)),
        ch("C", win(500, 50, 90)),
      ],
      "day1",
    );
    expect(r).toMatchObject({
      views: "B",
      reactions: "C",
      left: "B",
      overall: "B",
      provisional: false,
    });
  });

  it("ranks the week separately from the first day", () => {
    const channels = [
      ch("A", win(1, 1, 5), win(10, 10, 1)),
      ch("B", win(9, 9, 1), win(5, 5, 9)),
    ];
    expect(intakeLeaders(channels, "day1").overall).toBe("B");
    expect(intakeLeaders(channels, "week").overall).toBe("A");
  });

  it("gives no leader for ties, missing data or a single channel with data", () => {
    const tie = intakeLeaders(
      [ch("A", win(5, null, 3)), ch("B", win(5, null, 3))],
      "day1",
    );
    expect(tie).toMatchObject({
      views: null,
      reactions: null,
      left: null,
      overall: null,
    });
    const lone = intakeLeaders([ch("A", win(5, 1, 1)), ch("B", null)], "day1");
    expect(lone.overall).toBeNull();
    expect(
      intakeLeaders([ch("A", null), ch("B", null)], "week").overall,
    ).toBeNull();
  });

  it("flags a window that is still running as provisional", () => {
    const r = intakeLeaders(
      [ch("A", win(5, 1, 1, false)), ch("B", win(9, 2, 0))],
      "day1",
    );
    expect(r.provisional).toBe(true);
  });
});
