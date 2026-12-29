import { describe, expect, it } from "vitest";
import { canCancelPlacement, placementStage } from "./placement-stage";

describe("placement stage", () => {
  const stage = (value: object) => placementStage({ status: "RESERVED", publishedAt: null, deletedAt: null, managedPostId: null, telegramPostId: null, ...value } as never);
  it("names every state and allows to cancel only before the publication", () => {
    expect(stage({})).toBe("booked");
    expect(stage({ managedPostId: "m" })).toBe("scheduled");
    expect(stage({ managedPostId: "m", managedPost: { status: "FAILED" } })).toBe("missed");
    expect(stage({ status: "PUBLISHED", publishedAt: "2030-03-01T10:00:00.000Z" })).toBe("published");
    expect(stage({ status: "PUBLISHED", publishedAt: "x", deletedAt: "y" })).toBe("completed");
    expect(stage({ status: "CANCELLED", managedPostId: "m" })).toBe("cancelled");
    const can = (value: object) => canCancelPlacement({ status: "RESERVED", ...value } as never);
    expect([can({}), can({ managedPostId: "m" }), can({ status: "CANCELLED" }), can({ publishedAt: "x" })]).toEqual([true, true, false, false]);
  });
});
