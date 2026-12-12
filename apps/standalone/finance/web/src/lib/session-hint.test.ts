import { describe, expect, it } from "vitest";
import { SESSION_HINT_COOKIE, isSessionHintValue, writeSessionHint } from "./session-hint";

describe("session hint", () => {
  it("sets a readable cookie for a signed-in session", () => {
    const target = { cookie: "" };
    writeSessionHint(true, target);
    expect(target.cookie).toContain(`${SESSION_HINT_COOKIE}=1`);
    expect(target.cookie).not.toContain("HttpOnly");
    expect(target.cookie).toContain("Max-Age=2592000");
  });
  it("clears the cookie for a signed-out or rejected session", () => {
    const target = { cookie: "" };
    writeSessionHint(false, target);
    expect(target.cookie).toContain("Max-Age=0");
  });
  it("treats only the signed-in marker as a hint", () => {
    expect(isSessionHintValue("1")).toBe(true);
    expect(isSessionHintValue("")).toBe(false);
    expect(isSessionHintValue(undefined)).toBe(false);
  });
});
