import { describe, expect, it } from "vitest";
import { botAdCampaignAutoName, nextBotAdCampaignTitle } from "./bot-ad-campaign-auto-name";

describe("botAdCampaignAutoName", () => {
  it("formats day/month//promo", () => {
    expect(botAdCampaignAutoName("2026-12-05", "Promo A")).toBe("5/12//Promo A");
  });
  it("keeps just the promo when the date is unknown", () => {
    expect(botAdCampaignAutoName("", "Promo A")).toBe("Promo A");
  });
  it("is empty without a promo", () => {
    expect(botAdCampaignAutoName("2026-12-05", "")).toBe("");
  });
});

describe("nextBotAdCampaignTitle", () => {
  it("replaces an empty or previously generated title", () => {
    expect(nextBotAdCampaignTitle("", null, "5/12//B")).toBe("5/12//B");
    expect(nextBotAdCampaignTitle("5/12//A", "5/12//A", "6/12//A")).toBe("6/12//A");
  });
  it("never overwrites a title the user typed", () => {
    expect(nextBotAdCampaignTitle("My name", "5/12//A", "6/12//A")).toBeNull();
  });
  it("does nothing without a generated name", () => {
    expect(nextBotAdCampaignTitle("", null, "")).toBeNull();
  });
});
