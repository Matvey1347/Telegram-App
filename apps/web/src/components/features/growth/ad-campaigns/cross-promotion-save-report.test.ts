import { describe, expect, it } from "vitest";
import { summarizeSaveReport } from "./cross-promotion-save-report";

const slot = (managedPostId: string) => ({ publicationId: "p", telegramChannelId: "c", managedPostId });

describe("summarizeSaveReport", () => {
  it("is not partial without a report or without failures", () => {
    expect(summarizeSaveReport(undefined).partial).toBe(false);
    expect(summarizeSaveReport({ moved: [slot("a")], failed: [] })).toEqual({ failed: 0, total: 1, partial: false });
  });

  it("counts every confirmed and failed channel change", () => {
    const report = {
      removed: [slot("a")],
      moved: [slot("b")],
      edited: [slot("c")],
      failed: [{ ...slot("d"), action: "edit" as const, error: "x" }],
    };
    expect(summarizeSaveReport(report)).toEqual({ failed: 1, total: 4, partial: true });
  });
});
