import { describe, expect, it } from "vitest";
import { estimatedPlacementViews, placementLinkName } from "./placement-link-name";

describe("placementLinkName", () => {
  it("formats day/month//partner//views", () => {
    expect(placementLinkName({ date: "2026-12-05", partner: "Acme", views: 1250 })).toBe("5/12//Acme//1250");
  });
  it("trims the partner to Telegram's 32 character limit and keeps views", () => {
    const name = placementLinkName({ date: "2026-12-25", partner: "A very long partner channel name", views: 12500 });
    expect(Array.from(name).length).toBeLessThanOrEqual(32);
    expect(name.endsWith("//12500")).toBe(true);
  });
  it("shows dashes for unknown date and views", () => {
    expect(placementLinkName({ date: "", partner: "Acme" })).toBe("—//Acme//—");
  });
});

describe("estimatedPlacementViews", () => {
  it("splits views between promo placements and multiplies by exits", () => {
    expect(estimatedPlacementViews(1000, 2, 1)).toBe(500);
    expect(estimatedPlacementViews(1000, 1, 3)).toBe(3000);
    expect(estimatedPlacementViews(1000, 2, 3)).toBe(1500);
  });
  it("is unknown without base views", () => {
    expect(estimatedPlacementViews(null, 2, 2)).toBeNull();
  });
});
