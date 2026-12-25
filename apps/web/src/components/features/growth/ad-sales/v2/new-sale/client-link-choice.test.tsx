import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { creativeClient, creativeKey, hasStaleCreative, ownLinkCount, placementLinkId, type AdSaleClientLink } from "../../ad-sale-client-link";
import { ClientLinkChoice } from "./client-link-choice";
import type { NewSale } from "./shared";

const api = vi.hoisted(() => ({ listAdvertiserLinks: vi.fn() }));
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: api }));

const link = (id: string, channelName: string, over = {}) => ({ id, channelName, url: `t.me/${id}`, lastUsedAt: null, plannedAt: null, ...over });
const chosen: AdSaleClientLink = { advertiserId: "client-1", linkId: "a", label: "Cooking", own: {} };

function show(over: Partial<NewSale> = {}) {
  const setClientLink = vi.fn();
  const sale = { selectedAdvertiserId: "client-1", clientLink: null, setClientLink,
    placements: [{ key: "p1", channelId: "c1", date: "2026-12-26", time: "12:00" }], ...over } as unknown as NewSale;
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ClientLinkChoice sale={sale} channels={[{ id: "c1", title: "City" }, { id: "c2", title: "News" }] as never} timezone="UTC" onEdit={vi.fn()} />
  </QueryClientProvider>);
  return setClientLink;
}

describe("the client's link of a leads deal", () => {
  beforeEach(() => {
    api.listAdvertiserLinks.mockReset().mockResolvedValue([
      link("a", "Cooking"),
      link("b", "Travel", { lastUsedAt: "2026-12-12T10:00:00.000Z", plannedAt: "2026-12-25T10:00:00.000Z" }),
    ]);
  });

  it("lists the links in the server's order with their last use, none chosen", async () => {
    show();
    const rows = await screen.findAllByRole("radio");
    expect(rows.map(row => row.textContent)).toEqual([
      "No link", expect.stringContaining("not used yet"), expect.stringContaining("last used: 12 Dec · planned for 25 Dec")]);
    expect(rows[0]).toHaveAttribute("aria-checked", "true");
  });

  it("chooses a link for this client", async () => {
    const set = show();
    fireEvent.click(await screen.findByRole("radio", { name: /Travel/ }));
    expect(set).toHaveBeenCalledWith({ advertiserId: "client-1", linkId: "b", label: "Travel", own: {} });
  });

  it("offers a link of its own to each of several publications", async () => {
    show({ clientLink: chosen, placements: [
      { key: "p1", channelId: "c1", date: "2026-12-26", time: "12:00" },
      { key: "p2", channelId: "c2", date: "2026-12-26", time: "12:00" }] as never });
    expect(await screen.findByText("A separate link for each publication")).toBeInTheDocument();
  });

  it("asks nothing before a saved client is chosen", () => {
    show({ selectedAdvertiserId: null });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(api.listAdvertiserLinks).not.toHaveBeenCalled();
  });

  it("sends the placement's own link, else the deal's, and never another client's", () => {
    const choice = { ...chosen, own: { p2: "b", p3: "" } };
    expect(["p1", "p2", "p3"].map(key => placementLinkId(choice, "client-1", key, 3))).toEqual(["a", "b", undefined]);
    expect(placementLinkId(choice, "client-2", "p1", 3)).toBeUndefined();
  });

  it("drops a publication's own link once it is the only one and the switch is gone", () => {
    const override = { ...chosen, own: { p1: "b" } };
    expect(placementLinkId(override, "client-1", "p1", 2)).toBe("b");
    expect(placementLinkId(override, "client-1", "p1", 1)).toBe("a");
    expect(placementLinkId({ ...override, linkId: "" }, "client-1", "p1", 1)).toBeUndefined();
    expect(ownLinkCount(override, ["p1"])).toBe(0);
    expect(ownLinkCount({ ...override, own: { p1: "b", gone: "b" } }, ["p1", "p2"])).toBe(1);
  });
});

it("holds a creative's post to the buyer and link it was written for", () => {
  const written = creativeKey(creativeClient(chosen, "client-1", ["p1", "p2"], 2));
  const placement = (key: string) => ({ key, managedPostDraft: { promoId: "cr", creativeFor: written } });
  const sale = { leads: true, clientLink: chosen, selectedAdvertiserId: "client-1", postMode: "shared", placements: [placement("p1"), placement("p2")] } as never as Parameters<typeof hasStaleCreative>[0];
  expect(hasStaleCreative(sale)).toBe(false);
  expect(hasStaleCreative({ ...sale, selectedAdvertiserId: "client-2" })).toBe(true);
  expect(hasStaleCreative({ ...sale, clientLink: { ...chosen, linkId: "b" } })).toBe(true);
  expect(hasStaleCreative({ ...sale, clientLink: { ...chosen, linkId: "b" }, postMode: "none" })).toBe(false);
  expect(hasStaleCreative({ ...sale, clientLink: { ...chosen, linkId: "b" }, leads: false })).toBe(false);
});
