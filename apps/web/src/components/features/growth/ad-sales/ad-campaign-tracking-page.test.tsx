import type { AdCampaignTracking } from "@telegram-system/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import catalog from "@/i18n/locales/en/ad-sales/common";
import { AdCampaignTrackingReport } from "./ad-campaign-tracking-page";

const { getCampaignTracking } = vi.hoisted(() => ({
  getCampaignTracking: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: { getCampaignTracking } }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/providers/app-shell-workspace", () => ({
  useAppShellWorkspace: () => ({
    workspaceId: "workspace",
    availableWorkspaces: [{ id: "workspace", timezone: "UTC" }],
  }),
}));
vi.mock("@/providers/i18n-provider", () => {
  const i18n = {
    locale: "en",
    t: (key: keyof typeof catalog, values?: Record<string, number>) =>
      (catalog[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) =>
        String(values?.[name] ?? match),
      ),
  };
  return { useI18n: () => i18n, useOptionalI18n: () => i18n };
});
const at = "2026-03-05T12:00:00.000Z";
const report: AdCampaignTracking = {
  saleId: "sale-51",
  advertiser: { id: "client", name: "Buyer", companyName: "Example Company" },
  totals: { placements: 1, published: 1, views: 1200 },
  timeline: [{ at, views: 1000 }],
  channels: [
    { channelId: "channel", title: "Morning news", placements: 1, views: 1200 },
  ],
  creatives: [
    {
      key: "creative",
      preview: "Spring catalogue",
      mediaKind: null,
      placements: 1,
      views: 1200,
    },
  ],
  placements: [
    {
      id: "placement",
      channelId: "channel",
      status: "PUBLISHED",
      publishedAt: at,
      deletedAt: null,
      creativeKey: "creative",
      views: 1200,
      viewsFinal: false,
      postUrl: "https://t.me/c/123/42",
      series: [{ at, views: 950 }],
    },
  ],
};

function renderReport() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AdCampaignTrackingReport saleId={report.saleId} />
    </QueryClientProvider>,
  );
}

beforeEach(() => getCampaignTracking.mockReset());

it("shows the campaign totals, channels, creative and published Telegram link", async () => {
  getCampaignTracking.mockResolvedValue(report);
  renderReport();
  expect(await screen.findByText("Example Company")).toBeInTheDocument();
  expect(screen.getAllByText("Spring catalogue")).toHaveLength(2);
  expect(
    screen.getByRole("link", { name: "Open in Telegram" }),
  ).toHaveAttribute("href", report.placements[0].postUrl);
  expect(screen.getAllByText("1,200")).toHaveLength(4);
  expect(getCampaignTracking).toHaveBeenCalledTimes(1);
});

it("offers retry and keeps unknown views distinct from an empty campaign", async () => {
  getCampaignTracking
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({
      ...report,
      totals: { placements: 1, published: 0, views: null },
      timeline: [],
      channels: [],
      creatives: [],
      placements: [],
    });
  renderReport();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not load campaign tracking.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByText("No publications have gone live yet."),
  ).toBeInTheDocument();
  expect(screen.getByText("—")).toBeInTheDocument();
});
