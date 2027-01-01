import { describe, expect, it } from "vitest";
import { savePartialProblem, summarizeSaveReport } from "./cross-promotion-save-report";

const slot = (managedPostId: string) => ({ publicationId: "p", telegramChannelId: "c", managedPostId });

describe("summarizeSaveReport", () => {
  it("is not partial without a report or without failures", () => {
    expect(summarizeSaveReport(undefined).partial).toBe(false);
    expect(summarizeSaveReport({ moved: [slot("a")], failed: [] })).toEqual({
      failed: 0, total: 1, partial: false, retryable: 0, moveLimit: false, sendUnconfirmed: false,
    });
  });

  it("counts every confirmed and failed channel change", () => {
    const report = {
      removed: [slot("a")],
      moved: [slot("b")],
      edited: [slot("c")],
      failed: [{ ...slot("d"), action: "edit" as const, error: "x" }],
    };
    expect(summarizeSaveReport(report)).toEqual({
      failed: 1, total: 4, partial: true, retryable: 1, moveLimit: false, sendUnconfirmed: false,
    });
  });

  it("flags a save whose every failure is the move limit (9995)", () => {
    const limited = { ...slot("d"), error: "x", reason: "move-limit" as const };
    expect(summarizeSaveReport({ failed: [limited] })).toMatchObject({ partial: true, retryable: 0, moveLimit: true });
    expect(summarizeSaveReport({ failed: [limited, { ...slot("e"), error: "y" }] })).toMatchObject({ retryable: 1, moveLimit: true });
  });
});

describe("savePartialProblem (9995)", () => {
  const limited = { ...slot("d"), error: "x", reason: "move-limit" as const };

  it("counts only the retryable failures in a mixed save and describes the limit without retry advice", () => {
    const text = savePartialProblem(summarizeSaveReport({ failed: [limited, { ...slot("e"), error: "y" }] }));
    expect(text).toMatch(/did not confirm 1 of 2 channel changes; save again to retry/);
    expect(text).toMatch(/moved too many times/);
    expect(text.match(/save again/gi)).toHaveLength(1);
  });

  it("gives a refused move at its limit its own text with no retry advice", () => {
    const text = savePartialProblem(summarizeSaveReport({ failed: [limited] }));
    expect(text).toMatch(/moved too many times/);
    expect(text).not.toMatch(/did not confirm|again|retry/i);
  });

  it("says what to check when a removed post may be in the channel (#287)", () => {
    const unconfirmed = { ...slot("d"), error: "x", reason: "send-unconfirmed" as const };
    const text = savePartialProblem(summarizeSaveReport({ failed: [unconfirmed] }));
    expect(text).toMatch(/never confirmed its send.*not in the channel/);
    expect(text).not.toMatch(/channel changes/);
  });

  it("keeps the save-again advice for a plain partial save", () => {
    const text = savePartialProblem(summarizeSaveReport({ failed: [{ ...slot("e"), error: "y" }] }));
    expect(text).toMatch(/did not confirm 1 of 1 channel change/);
    expect(text).not.toMatch(/moved too many times/);
  });
});
