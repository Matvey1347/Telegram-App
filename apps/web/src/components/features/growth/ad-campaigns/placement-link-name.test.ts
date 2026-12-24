import { describe, expect, it } from "vitest";
import { placementAutoTitle, placementLinkName } from "./placement-link-name";

describe("placementLinkName", () => {
  it("formats partner//day/month without views", () => {
    expect(placementLinkName({ date: "2026-12-05", partner: "Acme" })).toBe("Acme//5/12");
  });
  it("trims the partner to Telegram's 32 character limit and keeps the date", () => {
    const name = placementLinkName({ date: "2026-12-25", partner: "A very long partner channel name here" });
    expect(Array.from(name).length).toBeLessThanOrEqual(32);
    expect(name.endsWith("//25/12")).toBe(true);
  });
  it("shows a dash for an unknown date", () => {
    expect(placementLinkName({ date: "", partner: "Acme" })).toBe("Acme//—");
  });
});

describe("placementAutoTitle", () => {
  it("builds the promotion title from partner and date", () => {
    expect(placementAutoTitle({ date: "2026-12-05", partner: " Acme " })).toBe("Acme · 5/12");
    expect(placementAutoTitle({ date: "", partner: "Acme" })).toBe("Acme");
    expect(placementAutoTitle({ date: "", partner: "" })).toBe("");
  });
});

import { placementDisplayTitle } from "./placement-link-name";

describe("placementDisplayTitle", () => {
  it("turns «partner · d/m» into «d/m//partner»", () => {
    expect(placementDisplayTitle("Acme · 5/12")).toBe("5/12//Acme");
  });
  it("leaves legacy titles alone", () => {
    expect(placementDisplayTitle("Mentor ↔ Business")).toBeNull();
  });
});
