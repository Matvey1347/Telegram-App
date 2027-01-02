import type { AdCampaignTracking } from "@telegram-system/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import catalog from "@/i18n/locales/en/ad-sales/common";
import { AdCampaignTrackingReport } from "./ad-campaign-tracking-page";

const { getCampaignTracking, look } = vi.hoisted(() => ({
  getCampaignTracking: vi.fn(),
  look: { design: "classic" },
}));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: look }) }));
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
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  LineChart: ({ data }: { data: { views: number }[] }) => (
    <output aria-label="Chart data">
      {data.map(({ views }) => views).join(", ")}
    </output>
  ),
  Line: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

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

it("shows the campaign and publication series without requesting another report", async () => {
  getCampaignTracking.mockResolvedValue(report);
  renderReport();
  expect(await screen.findByText("Example Company")).toBeInTheDocument();
  expect(screen.getAllByText("Spring catalogue")).toHaveLength(2);
  expect(screen.getAllByText("1,200")).toHaveLength(4);
  expect(
    screen.getByRole("link", { name: "Open in Telegram" }),
  ).toHaveAttribute("href", report.placements[0].postUrl);
  expect(screen.getByLabelText("Chart data")).toHaveTextContent("1000");
  fireEvent.click(screen.getByRole("button", { name: "Chart series" }));
  fireEvent.click(screen.getByRole("option", { name: /Morning news/ }));
  expect(screen.getByLabelText("Chart data")).toHaveTextContent("950");
  expect(getCampaignTracking).toHaveBeenCalledTimes(1);
});

it("keeps published placements visible when views history is unavailable", async () => {
  getCampaignTracking.mockResolvedValue({
    ...report,
    timeline: [],
    placements: [{ ...report.placements[0], series: [] }],
  });
  renderReport();
  expect(await screen.findByText("No views history yet.")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Open in Telegram" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Chart series" }),
  ).not.toBeInTheDocument();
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

it.each([["v2", "newSale.directSale"], ["classic", "Direct sale"]])("names a sale without a client in %s", async (design, shown) => {
  look.design = design;
  getCampaignTracking.mockResolvedValue({ ...report, advertiser: { id: null, name: "Direct sale", companyName: null } });
  renderReport();
  expect(await screen.findByText(shown)).toBeInTheDocument();
  look.design = "classic";
});
