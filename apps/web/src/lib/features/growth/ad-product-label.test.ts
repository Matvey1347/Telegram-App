import { expect, it } from "vitest";
import { adProductLabel } from "./ad-product-label";

it("translates only the seeded format name", () => {
  expect(adProductLabel("No auto-delete", true)).toBe("Без удаления");
  expect(adProductLabel("No auto-delete", false)).toBe("No auto-delete");
  expect(adProductLabel("1/24", true)).toBe("1/24");
});
