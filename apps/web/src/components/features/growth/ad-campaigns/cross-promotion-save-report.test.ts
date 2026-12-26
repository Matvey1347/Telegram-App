import { describe, expect, it } from "vitest";
import { savePartialProblem, summarizeSaveReport } from "./cross-promotion-save-report";

const slot = (managedPostId: string) => ({ publicationId: "p", telegramChannelId: "c", managedPostId });

describe("summarizeSaveReport", () => {
  it("is not partial without a report or without failures", () => {
    expect(summarizeSaveReport(undefined).partial).toBe(false);
    expect(summarizeSaveReport({ moved: [slot("a")], failed: [] })).toEqual({ failed: 0, total: 1, partial: false, moveLimit: false, onlyMoveLimit: false });
  });

  it("counts every confirmed and failed channel change", () => {
    const report = {
      removed: [slot("a")],
      moved: [slot("b")],
      edited: [slot("c")],
      failed: [{ ...slot("d"), action: "edit" as const, error: "x" }],
    };
    expect(summarizeSaveReport(report)).toEqual({ failed: 1, total: 4, partial: true, moveLimit: false, onlyMoveLimit: false });
  });

  it("flags a save whose every failure is the move limit (9995)", () => {
    const limited = { ...slot("d"), error: "x", reason: "move-limit" as const };
    expect(summarizeSaveReport({ failed: [limited] })).toMatchObject({ partial: true, moveLimit: true });
    expect(summarizeSaveReport({ failed: [limited, { ...slot("e"), error: "y" }] })).toMatchObject({ moveLimit: true, onlyMoveLimit: false });
  });
});
