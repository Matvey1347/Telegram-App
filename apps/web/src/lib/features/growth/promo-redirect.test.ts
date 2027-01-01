import { describe, expect, it } from "vitest";
import { legacyPromoTarget } from "./promo-redirect";

describe("legacy promo links", () => {
  it("moves old promo addresses and preserves the remaining parameters", () => {
    expect(legacyPromoTarget("section=promo&promoId=123&workspaceId=w")).toBe("/promos?promoId=123&workspaceId=w");
    expect(legacyPromoTarget("view=promos&promoId=123")).toBe("/promos?promoId=123");
    expect(legacyPromoTarget("section=campaigns")).toBeNull();
  });
});
