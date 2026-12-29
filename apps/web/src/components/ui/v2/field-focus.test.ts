import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../../../app/(internal)/nexeloq-v2/components.css"), "utf8");

describe("focus of a form field in the new design", () => {
  it("replaces the global outline with one ring on the field border", () => {
    expect(css).toMatch(/\[data-field\]:focus-visible:not\(\.nx-box \*\) \{ outline: none; border-color: var\(--focus\);/);
  });
});
