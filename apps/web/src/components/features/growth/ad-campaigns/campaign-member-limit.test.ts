import { describe, expect, it } from "vitest";
import type { AdCampaign } from "@/lib/api";
import { campaignAttributedCount, campaignJoinedCount, campaignPendingCount } from "./ads-workspace-campaign-summary";
import { campaignRowNumbers } from "./campaign-row-numbers";

const campaign = (memberLimit: number | null) => ({
  id: "limited",
  price: 1000,
  currency: "UAH",
  inviteLinks: [
    { id: "a", joinedCount: 627, requestedCount: 0, memberLimit },
    { id: "b", joinedCount: 10, requestedCount: 5, memberLimit: null },
  ],
}) as unknown as AdCampaign;

describe("invite link member limit", () => {
  it("counts no more joins than the limit of each link", () => {
    expect(campaignRowNumbers(campaign(50), undefined)).toMatchObject({ joined: 60, pending: 5, attributed: 65, costPerJoined: 1000 / 65 });
    expect(campaignJoinedCount(campaign(50))).toBe(60);
    expect(campaignPendingCount(campaign(50))).toBe(5);
    expect(campaignAttributedCount(campaign(50))).toBe(65);
  });

  it("changes nothing for a link without a limit", () => {
    expect(campaignRowNumbers(campaign(null), undefined)).toMatchObject({ joined: 637, pending: 5, attributed: 642 });
    expect(campaignJoinedCount(campaign(null))).toBe(637);
  });
});
