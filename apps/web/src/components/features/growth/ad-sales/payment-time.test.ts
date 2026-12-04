import { describe, expect, it } from "vitest";
import { resolvePaymentTime } from "./payment-time";

describe("ad sale payment local time", () => {
  it("uses workspace-local midnight and the correct seasonal offset", () => {
    expect(resolvePaymentTime("2026-12-03", "00:30", "Europe/Warsaw")?.toISOString()).toBe("2026-12-02T23:30:00.000Z");
    expect(resolvePaymentTime("2026-07-03", "00:30", "Europe/Warsaw")?.toISOString()).toBe("2026-07-02T22:30:00.000Z");
  });

  it("rejects nonexistent spring clock times and retains the date of an ambiguous autumn clock time", () => {
    expect(resolvePaymentTime("2026-03-29", "02:30", "Europe/Warsaw")).toBeNull();
    const repeated = resolvePaymentTime("2026-10-25", "02:30", "Europe/Warsaw");
    expect(["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"]).toContain(repeated?.toISOString());
  });
});
