import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AdCampaign } from "@/lib/api-types/growth/ad-campaigns";
import { AnalyticsPanel } from "./ad-campaign-detail-panels";

const campaign = (funnel: unknown) =>
  ({ currency: "USD", analytics: { funnel } }) as unknown as AdCampaign;

describe("AnalyticsPanel funnel counts", () => {
  it("shows views, requests and subscribers counts", () => {
    render(
      <AnalyticsPanel
        campaign={campaign({ views: 1000, requests: 50, subscribers: 40, costPerRequest: null, costPerSubscriber: null, viewsToRequests: 0.05, requestsToSubscribers: 0.8, viewsToSubscribers: 0.04 })}
      />,
    );
    expect(screen.getByText("Funnel views")).toBeTruthy();
    expect(screen.getByText("Funnel requests")).toBeTruthy();
    expect(screen.getByText("Funnel subscribers")).toBeTruthy();
    expect(screen.getByText("Views → subscribers")).toBeTruthy();
  });

  it("names the bottleneck step", () => {
    const c = {
      currency: "USD",
      analytics: { funnel: { views: 1000, requests: 5, subscribers: 4, viewsToRequests: 0.005 }, bottleneck: { bottleneck: "views_to_requests", status: "bottleneck", steps: [] } },
    } as unknown as AdCampaign;
    render(<AnalyticsPanel campaign={c} />);
    expect(screen.getByText("Funnel bottleneck")).toBeTruthy();
    expect(screen.getAllByText("Views → requests").length).toBe(2);
  });
});
