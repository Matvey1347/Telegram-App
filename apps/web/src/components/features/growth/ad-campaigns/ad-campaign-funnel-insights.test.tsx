import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adCampaignsApi } from "@/lib/api";
import type { AdCampaign } from "@/lib/api-types/growth/ad-campaigns";
import { AdCampaignFunnelInsights } from "./ad-campaign-funnel-insights";

vi.mock("@/lib/api", () => ({ adCampaignsApi: { explainFunnel: vi.fn() } }));

const step = (status: string, bottleneck: string | null = null) => ({ status, bottleneck, steps: [] });
const show = (status: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AdCampaignFunnelInsights
        campaign={{
          id: "c1",
          analytics: {
            bottleneck: step("insufficient_data"),
            linkFunnels: [{
              inviteLinkId: "l1", name: "Promo A", requests: 40, subscribers: 10, retention7d: 0.5,
              bottleneck: step(status, status === "bottleneck" ? "requests_to_subscribers" : null),
            }],
          },
        } as unknown as AdCampaign}
      />
    </QueryClientProvider>,
  );

describe("AdCampaignFunnelInsights", () => {
  beforeEach(() => vi.mocked(adCampaignsApi.explainFunnel).mockReset());

  it("shows where each invite link loses people", () => {
    show("bottleneck");
    expect(screen.getByText("Promo A")).toBeTruthy();
    expect(screen.getByText("50.0%")).toBeTruthy();
    expect(screen.getByText("Requests → subscribers")).toBeTruthy();
  });

  it("asks for the explanation only on click and shows hypotheses", async () => {
    vi.mocked(adCampaignsApi.explainFunnel).mockResolvedValue({ explanation: "Requests are lost.", hypotheses: ["Approve faster"] });
    show("bottleneck");
    expect(adCampaignsApi.explainFunnel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Explain funnel" }));
    expect(await screen.findByText("Requests are lost.")).toBeTruthy();
    expect(screen.getByText("Approve faster")).toBeTruthy();
    expect(adCampaignsApi.explainFunnel).toHaveBeenCalledWith("c1");
  });

  it("offers no AI call when every sample is too small", () => {
    show("insufficient_data");
    expect(screen.queryByRole("button", { name: "Explain funnel" })).toBeNull();
    expect(screen.getByText("Not enough data for an explanation yet.")).toBeTruthy();
  });
});
