import { describe, expect, it } from "vitest";
import { summarizeSaveReport } from "./cross-promotion-save-report";

const slot = (managedPostId: string) => ({ publicationId: "p", telegramChannelId: "c", managedPostId });

describe("summarizeSaveReport", () => {
  it("is not partial without a report or without failures", () => {
    expect(summarizeSaveReport(undefined).partial).toBe(false);
    expect(summarizeSaveReport({ moved: [slot("a")], failed: [] })).toEqual({ failed: 0, total: 1, partial: false, moveLimit: false, otherFailures: 0 });
  });

  it("counts every confirmed and failed channel change", () => {
    const report = {
      removed: [slot("a")],
      moved: [slot("b")],
      edited: [slot("c")],
      failed: [{ ...slot("d"), action: "edit" as const, error: "x" }],
    };
    expect(summarizeSaveReport(report)).toEqual({ failed: 1, total: 4, partial: true, moveLimit: false, otherFailures: 1 });
  });

  it("distinguishes a limit from other failures in a mixed report", () => {
    expect(summarizeSaveReport({ failed: [
      { ...slot("a"), error: "MANAGED_POST_MOVE_TIMES_LIMIT" },
      { ...slot("b"), error: "Telegram did not confirm the move" },
    ] })).toMatchObject({ moveLimit: true, otherFailures: 1 });
  });
});
