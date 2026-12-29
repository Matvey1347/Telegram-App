import { describe, expect, it } from "vitest";
import { adsSectionHeader } from "./ads-section-header";

describe("adsSectionHeader", () => {
  it("gives every ads section its own purpose and creation action", () => {
    const campaigns = adsSectionHeader("campaigns");
    const hypotheses = adsSectionHeader("hypotheses");
    const promo = adsSectionHeader("promo");

    expect(campaigns.title).toBe("Ad campaigns");
    expect(hypotheses.subtitle).toBeUndefined();
    expect(promo.subtitle).toBeUndefined();
  });

  it("uses a combined mutual-promotion title", () => {
    expect(adsSectionHeader("mutual-promotion").title).toBe(
      "Mutual promotion",
    );
    expect(adsSectionHeader("own-promotion").title).toBe(
      "Own-channel promotion",
    );
  });

  it("is Russian in the new design and stays as it was in the classic one", () => {
    expect(adsSectionHeader("mutual-promotion", true)).toMatchObject({ title: "ВП", actionLabel: "Новое ВП" });
    expect(adsSectionHeader("mutual-promotion").actionLabel).toBe("New placement");
    expect(adsSectionHeader("campaigns", true)).toEqual(adsSectionHeader("campaigns"));
  });
});
