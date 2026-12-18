import { describe, expect, it } from "vitest";
import {
  compareTheoryChannels,
  THEORY_SAMPLE,
  type TheoryChannelInput,
} from "./dashboard-theory-compare";

const ch = (
  id: string,
  vpJoined: number | null,
  vpLeft: number | null,
  vpViews: number | null,
): TheoryChannelInput => ({ id, title: id, vpJoined, vpLeft, vpViews });

describe("compareTheoryChannels", () => {
  it("picks the channel with the best kept-subscriber share", () => {
    const result = compareTheoryChannels([
      ch("A", 500, 100, 5000),
      ch("B", 500, 50, 4000),
      ch("C", 500, 200, 9000),
    ]);
    expect(result.status).toBe("ready");
    expect(result.winnerId).toBe("B");
    expect(result.rows.find((r) => r.id === "B")).toMatchObject({
      kept: 450,
      retention: 0.9,
      viewsPerAdmitted: 8,
    });
  });

  it("breaks a retention tie (<1 pp) by views per admitted request", () => {
    const result = compareTheoryChannels([
      ch("A", 500, 50, 4000),
      ch("B", 500, 50, 6000),
      ch("C", 500, 200, 9000),
    ]);
    expect(result.winnerId).toBe("B");
  });

  it("gives no winner when retention and views both tie", () => {
    const result = compareTheoryChannels([
      ch("A", 500, 50, 5000),
      ch("B", 500, 50, 5000),
      ch("C", 500, 200, 9000),
    ]);
    expect(result.status).toBe("ready");
    expect(result.winnerId).toBeNull();
  });

  it("does not compare unequal samples", () => {
    const result = compareTheoryChannels([
      ch("A", 500, 50, 5000),
      ch("B", 320, 10, 4000),
      ch("C", 500, 20, 9000),
    ]);
    expect(result.status).toBe("below-sample");
    expect(result.winnerId).toBeNull();
    expect(THEORY_SAMPLE).toBe(500);
  });

  it("does not compare samples that differ by more than 5%", () => {
    const result = compareTheoryChannels([
      ch("A", 500, 50, 5000),
      ch("B", 700, 10, 4000),
      ch("C", 500, 20, 9000),
    ]);
    expect(result.status).toBe("unequal");
  });

  it("reports incomplete data instead of guessing", () => {
    expect(
      compareTheoryChannels([
        ch("A", 500, 50, 5000),
        ch("B", 500, null, 4000),
        ch("C", 500, 20, 9000),
      ]).status,
    ).toBe("incomplete");
    expect(
      compareTheoryChannels([ch("A", 500, 50, 5000), ch("B", 500, 1, 4000)])
        .status,
    ).toBe("incomplete");
  });
});
