import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "assistant.css"), "utf8");
const rule = (selector: string) =>
  css.split("\n").find((line) => line.startsWith(`${selector} {`)) ?? "";

describe("Groshly assistant composer styles", () => {
  it("keeps tool buttons compact instead of 44px", () => {
    expect(rule(".groshly-assistant-input > button")).toMatch(/width: 36px; height: 36px/);
  });

  it("keeps the placeholder on one line and text at 16px (no iOS zoom)", () => {
    expect(rule(".groshly-assistant-input textarea::placeholder")).toContain("nowrap");
    expect(rule(".groshly-assistant-input textarea")).toContain("font-size: 16px");
  });

  it("respects the bottom safe area", () => {
    expect(rule(".groshly-assistant-composer")).toContain("safe-area-inset-bottom");
  });
});
