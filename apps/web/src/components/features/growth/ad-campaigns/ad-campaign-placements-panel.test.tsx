import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PlacementsPanel, PlanPlacements, placementPostUrl } from "./ad-campaign-placements-panel";
import { renderInRussian } from "@/test/render-with-i18n";

const api = vi.hoisted(() => ({
  placements: vi.fn(),
  checkPlacements: vi.fn(),
  planPlacements: vi.fn(),
  checkPlanPlacements: vi.fn(),
}));
const auth = vi.hoisted(() => ({ canEdit: true }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: {} } }) }));
vi.mock("@/lib/features/workspace/workspace-can", () => ({
  workspaceCan: (_access: unknown, key: string) => auth.canEdit && key === "advertising.editAny",
}));
vi.mock("@/lib/api", () => ({ adCampaignsApi: api }));

const page = (items: unknown[]) => ({
  coverage: "UNKNOWN",
  items,
  pagination: { page: 1, pageSize: 10, totalItems: items.length, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
});
const item = {
  id: "o",
  source: "SEARCH",
  observedChannelTgId: "-1001234",
  observedMessageId: 7,
  observedChannelTitle: "Partner News",
  observedChannelUsername: "partner",
  messageDate: "2026-12-10T12:00:00.000Z",
  firstObservedAt: "2026-12-11T00:00:00.000Z",
  lastObservedAt: "2026-12-11T00:00:00.000Z",
  availability: "AVAILABLE",
};

function renderPanel(canEdit = true, element = <PlacementsPanel campaignId="c" />) {
  auth.canEdit = canEdit;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}

describe("PlacementsPanel", () => {
  beforeEach(() => {
    api.placements.mockReset().mockResolvedValue(page([item]));
    api.checkPlacements.mockReset();
    api.planPlacements.mockReset().mockResolvedValue(page([item]));
    api.checkPlanPlacements.mockReset();
  });

  it("shows where the post was seen, with a link to it", async () => {
    renderPanel(false);
    const link = await screen.findByRole("link", { name: "Partner News" });
    expect(link.getAttribute("href")).toBe("https://t.me/partner/7");
    const seen = new Date(item.lastObservedAt).toLocaleString();
    expect(screen.getByText(`Found in channel posts · last seen ${seen}`)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check channels" })).toBeNull();
    expect(screen.getByText(/searched for automatically once a day/)).toBeTruthy();
    expect(placementPostUrl({ ...item, observedChannelUsername: null })).toBe("https://t.me/c/1234/7");
  });

  it("uses the interface language for both placement dates", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderInRussian(<QueryClientProvider client={client}><PlacementsPanel campaignId="c" /></QueryClientProvider>);
    await screen.findByRole("link", { name: "Partner News" });
    expect(screen.getByText(new Date(item.messageDate).toLocaleString("ru-RU"))).toBeTruthy();
    expect(screen.getByText(new RegExp(new Date(item.lastObservedAt).toLocaleString("ru-RU").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeTruthy();
  });

  it("checks the typed channels and reports each one, without claiming full coverage", async () => {
    api.placements.mockResolvedValue(page([]));
    api.checkPlacements.mockResolvedValue({
      coverage: "UNKNOWN",
      channels: [
        { channel: "one", status: "CHECKED", found: 1 },
        { channel: "two", status: "UNAVAILABLE", found: 0 },
      ],
    });
    renderPanel();
    expect(await screen.findByText(/Nothing found yet/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Extra channels"), { target: { value: "@one, @two" } });
    fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
    expect(await screen.findByText("one: 1 post found")).toBeTruthy();
    expect(screen.getByText("two: no access")).toBeTruthy();
    expect(api.checkPlacements).toHaveBeenCalledWith("c", { channels: ["@one", "@two"] });
  });

  it("explains what is missing instead of showing an error code", async () => {
    api.checkPlacements.mockRejectedValue({ response: { data: { message: "AD_PLACEMENT_CHANNEL_MISSING" } } });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Check channels" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Add a partner channel");
  });

  it("shows and checks the partner posts of a mutual promotion", async () => {
    api.checkPlanPlacements.mockRejectedValue({ response: { data: { message: "AD_PLACEMENT_LINK_MISSING" } } });
    renderPanel(true, <PlanPlacements plan={{ id: "p", kind: "DIRECT_MUTUAL", status: "COMPLETED" }} />);
    expect(await screen.findByRole("link", { name: "Partner News" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This promotion has no invite link to search for.");
    expect(api.checkPlanPlacements).toHaveBeenCalledWith("p", { channels: [] });
    expect(api.placements).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { id: "p", kind: "DIRECT_MUTUAL", status: "DRAFT" },
    { id: "p", kind: "OWN_CHANNELS", status: "COMPLETED" },
  ] as const)("has nothing to search for in %o", (plan) => {
    renderPanel(true, <PlanPlacements plan={plan} />);
    expect(screen.queryByText("Where it was published")).toBeNull();
    expect(api.planPlacements).not.toHaveBeenCalled();
  });
});
