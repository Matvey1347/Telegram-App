import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("v2 tab row", () => {
  it("never shrinks a tab below its label, so the row scrolls instead of overlapping", () => {
    const css = readFileSync(resolve(__dirname, "../../../app/(internal)/nexeloq-v2/components.css"), "utf8");
    const rule = css.match(/html\[data-design="v2"\] \.nx-tabs button \{([^}]*)\}/);
    expect(rule, "a .nx-tabs button rule exists").not.toBeNull();
    expect(rule![1]).toMatch(/flex(-shrink)?\s*:\s*(none|0)\b/);
  });
});
