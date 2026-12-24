import { describe, expect, it } from "vitest";
import { normalizeAuthReturnTo } from "./auth";

describe("normalizeAuthReturnTo (audit 2026-12-20 H-1)", () => {
  it.each([
    "//evil.example",
    "/\\evil.example",
    "/\\/evil.example",
    "/\\\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r\\evil.example",
    "https://evil.example",
    "javascript:alert(1)",
  ])("rejects %j", (value) => {
    expect(normalizeAuthReturnTo(value)).toBeNull();
  });

  it.each(["/", "/campaigns?x=1#a", "/workspace/settings"])("keeps %s", (value) => {
    expect(normalizeAuthReturnTo(value)).toBe(value);
  });

  it("rejects auth pages", () => {
    expect(normalizeAuthReturnTo("/login")).toBeNull();
  });
});
