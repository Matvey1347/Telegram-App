import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import {
  adCampaignKeys, adHypothesisKeys, botAdsKeys, botBillingKeys, mutualPromotionFolderKeys,
} from "./query-keys";
import * as growth from "./query-keys/growth";

describe("growth query key contracts", () => {
  it("re-exports the growth factories from the facade", () => {
    const facade = { adCampaignKeys, adHypothesisKeys, botAdsKeys, botBillingKeys, mutualPromotionFolderKeys };
    expect(Object.keys(growth).sort()).toEqual(Object.keys(facade).sort());
    for (const [name, factory] of Object.entries(facade)) {
      expect(growth[name as keyof typeof growth]).toBe(factory);
    }
  });

  it("preserves ad hypothesis and campaign keys", () => {
    expect(adHypothesisKeys.all).toEqual(["ad-hypotheses"]);
    expect(adHypothesisKeys.list({ q: "a" }, "USD")).toEqual(["ad-hypotheses", "list", { q: "a" }, "USD"]);
    expect(adHypothesisKeys.detail("h1")).toEqual(["ad-hypotheses", "detail", "h1", undefined]);
    expect(adCampaignKeys.root).toEqual(["ad-campaigns"]);
    expect(adCampaignKeys.list()).toEqual(["ad-campaigns"]);
    expect(adCampaignKeys.detail("c1", "USD")).toEqual(["ad-campaigns", "detail", "c1", "USD"]);
    expect(adCampaignKeys.page({ page: 2 })).toEqual(["ad-campaigns", "list", { page: 2 }]);
    expect(adCampaignKeys.admissionViewAnalytics("c1")).toEqual(["ad-campaign-admission-view-analytics", "c1"]);
    expect(adCampaignKeys.retention("c1")).toEqual(["ad-campaign-retention", "c1"]);
    expect(adCampaignKeys.inviteLinkWindows("c1")).toEqual(["ad-campaign-invite-windows", "c1"]);
    expect(adCampaignKeys.inviteLinkHistory("c1")).toEqual(["campaign-invite-link-history", "c1"]);
  });

  it("preserves mutual promotion folder keys", () => {
    expect(mutualPromotionFolderKeys.all).toEqual(["mutual-promotion-folders"]);
    expect(mutualPromotionFolderKeys.inviteOptionsRoot()).toEqual(["mutual-promotion-folders", "invite-options"]);
    expect(mutualPromotionFolderKeys.list()).toEqual(["mutual-promotion-folders", "list", {}]);
    expect(mutualPromotionFolderKeys.detail("f1")).toEqual(["mutual-promotion-folders", "detail", "f1"]);
    expect(mutualPromotionFolderKeys.detail("f1", "USD")).toEqual(["mutual-promotion-folders", "detail", "f1", "USD"]);
    expect(mutualPromotionFolderKeys.inviteOptions({ channelIds: ["b", "a"], endsAt: "e" })).toEqual([
      "mutual-promotion-folders", "invite-options", null, ["b", "a"], null, "e", false,
    ]);
  });

  it("preserves bot billing and bot ads keys", () => {
    expect(botBillingKeys.workspaceProviders()).toEqual(["bot-billing", "workspace", "providers"]);
    expect(botBillingKeys.root("b1")).toEqual(["bot-billing", "b1"]);
    expect(botBillingKeys.overview("b1")).toEqual(["bot-billing", "b1", "overview", "PRODUCTION"]);
    for (const name of ["analytics", "plans", "coupons", "providers"] as const) {
      expect(botBillingKeys[name]("b1")).toEqual(["bot-billing", "b1", name]);
    }
    expect(botBillingKeys.subscribers("b1", { page: 1 })).toEqual(["bot-billing", "b1", "subscribers", { page: 1 }]);
    expect(botBillingKeys.users("b1", { page: 1 })).toEqual(["bot-billing", "b1", "users", { page: 1 }]);
    expect(botBillingKeys.financeAi("b1")).toEqual(["bot-billing", "b1", "finance-ai"]);
    expect(botBillingKeys.workspaceFinanceAi()).toEqual(["bot-billing", "workspace", "finance-ai"]);
    const scope = ["bot-ads", "w1", "b1", "TEST"];
    expect(botAdsKeys.placementPromos("w1", "b1", "TEST")).toEqual([...scope, "placement-promos"]);
    expect(botAdsKeys.channels("w1", "b1", "TEST", "own")).toEqual([...scope, "channels", "own"]);
    expect(botAdsKeys.promos("w1", "b1", "TEST")).toEqual([...scope, "promos"]);
    expect(botAdsKeys.links("w1", "b1", "TEST")).toEqual([...scope, "links"]);
  });

  it("invalidates only the targeted family by prefix", async () => {
    const client = new QueryClient();
    const detail = mutualPromotionFolderKeys.detail("f1", "USD");
    const campaign = adCampaignKeys.detail("c1", "USD");
    client.setQueryData(detail, 1);
    client.setQueryData(campaign, 1);
    await client.invalidateQueries({ queryKey: mutualPromotionFolderKeys.all });
    expect(client.getQueryState(detail)?.isInvalidated).toBe(true);
    expect(client.getQueryState(campaign)?.isInvalidated).toBe(false);
    client.clear();
  });
});
