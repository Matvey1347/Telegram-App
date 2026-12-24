import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  AdCampaign, AdCampaignAnalyticsFields, AdCampaignAnalyticsInput,
  AdCampaignAnalyticsSummary, AdCampaignAdmissionAnalyticsHistory,
  AdCampaignPerformanceSummary, AdCampaignAdmissionLatestBatch,
} from "./ad-campaigns";
import type { AdCampaignResultMoney } from "@telegram-system/shared";

describe("ad campaign analytics public contract", () => {
  it("retains nullable input, history, and summary fields", () => {
    expectTypeOf<AdCampaignAnalyticsInput["subscribersBefore"]>().toEqualTypeOf<number | null | undefined>();
    expectTypeOf<AdCampaignAnalyticsFields["cpa"]>().toEqualTypeOf<number | string | null | undefined>();
    expectTypeOf<AdCampaignAnalyticsSummary["cpa"]>().toEqualTypeOf<number | null | undefined>();
    expectTypeOf<AdCampaignAdmissionAnalyticsHistory["latestBatch"]>().toEqualTypeOf<AdCampaignAdmissionLatestBatch | null>();
    expectTypeOf<AdCampaignPerformanceSummary["avgCpa"]>().toEqualTypeOf<number | null>();
    expectTypeOf<AdCampaign["resultMoney"]>().toEqualTypeOf<AdCampaignResultMoney | undefined>();
  });

  it("preserves monetary precision and nulls in a response fixture", () => {
    const response: AdCampaignAnalyticsFields = {
      cpa: "123456789.12345678", activeCpa: null, cappedActiveCpa: 0.125,
      subscribersBefore: null, analyticsNotes: null,
    };
    expect(JSON.stringify(response)).toBe('{"cpa":"123456789.12345678","activeCpa":null,"cappedActiveCpa":0.125,"subscribersBefore":null,"analyticsNotes":null}');
  });
});
