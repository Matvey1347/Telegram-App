import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { followOwnLinks, ownLinkCount, placementLinkId, type AdSaleClientLink } from "../../ad-sale-client-link";
import { ClientLinkChoice } from "./client-link-choice";
import type { NewSale } from "./shared";

const api = vi.hoisted(() => ({ listAdvertiserLinks: vi.fn(), listAdvertiserChannels: vi.fn(), createAdvertiserLink: vi.fn() }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: api }));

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
    api.listAdvertiserChannels.mockReset().mockResolvedValue([]);
    api.listAdvertiserLinks.mockReset().mockResolvedValue([
      link("a", "Cooking"),
      link("b", "Travel", { lastUsedAt: "2026-12-12T10:00:00.000Z", plannedAt: "2026-12-25T10:00:00.000Z" }),
    ]);
  });

  it("adds a link to a saved client channel without links", async () => {
    api.listAdvertiserLinks.mockResolvedValue([]);
    api.listAdvertiserChannels.mockResolvedValue([{ id: "channel-1", title: "News", links: [] }]);
    api.createAdvertiserLink.mockResolvedValue(link("new", "News"));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add link" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Link" }), { target: { value: "t.me/new" } });
    fireEvent.click(await screen.findByRole("button", { name: "Client's channel" }));
    fireEvent.click(await screen.findByRole("option", { name: /News/ }));
    expect(screen.getByRole("textbox", { name: "Link" })).toHaveValue("t.me/new");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.createAdvertiserLink).toHaveBeenCalledWith("client-1", { channelId: "channel-1", url: "t.me/new" }));
  });

  it("lists the links in the server's order with their last use, none chosen", async () => {
    show();
    await screen.findByText(/last used: 12 Dec/);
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

  it("offers to add a link in the sale when the client has no saved links", async () => {
    api.listAdvertiserLinks.mockResolvedValue([]);
    api.createAdvertiserLink.mockImplementation(async () => {
      const saved = link("new", "Client channel");
      api.listAdvertiserLinks.mockResolvedValue([saved]);
      return saved;
    });
    const select = show();
    fireEvent.click(await screen.findByRole("button", { name: "Add link" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Client's channel" }), { target: { value: "Client channel" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Link" }), { target: { value: "t.me/new" } });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    expect(await screen.findByRole("radio", { name: /Client channel/ })).toBeVisible();
    expect(api.createAdvertiserLink).toHaveBeenCalledWith("client-1", { channelName: "Client channel", url: "t.me/new" });
    expect(select).toHaveBeenCalledWith({ advertiserId: "client-1", linkId: "new", label: "Client channel", own: {} });
  });

  it("offers a link of its own to each of several publications", async () => {
    show({ clientLink: chosen, placements: [
      { key: "p1", channelId: "c1", date: "2026-12-26", time: "12:00" },
      { key: "p2", channelId: "c2", date: "2026-12-26", time: "12:00" }] as never });
    expect(await screen.findByText("A separate link for each publication")).toBeInTheDocument();
  });

  it.each([["the last link was archived", () => api.listAdvertiserLinks.mockResolvedValue([]), "no longer available"],
    ["the links could not be loaded", () => api.listAdvertiserLinks.mockRejectedValue(new Error("403")), "could not be checked"],
    ["the chosen one is not among the links", () => api.listAdvertiserLinks.mockResolvedValue([link("b", "Travel")]), "no longer available"],
  ])("shows a saved link as unavailable and lets it be taken off when %s", async (_, answer, says) => {
    answer();
    const set = show({ clientLink: chosen });
    const row = await screen.findByText(new RegExp(says));
    expect(row.closest("[role=radio]")).toHaveTextContent("Cooking");
    expect(row.closest("[role=radio]")).toBeChecked();
    expect(set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "No link" }));
    expect(set).toHaveBeenCalledExactlyOnceWith({ ...chosen, linkId: "", label: "" });
  });

  it("offers the way out also while the links are still loading", () => {
    api.listAdvertiserLinks.mockReturnValue(new Promise(() => undefined));
    show({ clientLink: chosen });
    expect(screen.getByRole("radio", { name: "No link" })).toBeEnabled();
    expect(screen.queryByText(/no longer available/)).toBeNull();
  });

  it.each([["is empty", []], ["has only others", [link("a", "Cooking")]]])("says that a publication's own link is gone when the list %s, and lets it be changed", async (_, list) => {
    api.listAdvertiserLinks.mockResolvedValue(list);
    const set = show({ clientLink: { ...chosen, linkId: "", label: "", own: { p2: "lost" } }, placements: [
      { key: "p1", channelId: "c1", date: "2026-12-26", time: "12:00" },
      { key: "p2", channelId: "c2", date: "2026-12-26", time: "12:00" }] as never });
    expect(await screen.findByRole("alert")).toHaveTextContent("not available");
    const own = screen.getByRole("button", { name: /News/, hidden: true });
    expect(own).toHaveTextContent("Unavailable link");
    fireEvent.click(own);
    fireEvent.click(await screen.findByRole("option", { name: "No link", hidden: true }));
    expect(set).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ own: { p2: "" } }));
  });

  it("moves an own link with its publication and forgets it when that is not certain", () => {
    const at = (channelId: string, day: number) => ({ key: `placement:${channelId}:${day}`, channelId });
    const own = (links: Record<string, string>, before: ReturnType<typeof at>[], after: ReturnType<typeof at>[], ids = ["c1", "c2"]) =>
      followOwnLinks({ ...chosen, own: links }, before, after, ids).own;
    expect(own({ "placement:c2:1": "b" }, [at("c1", 1), at("c2", 1)], [at("c1", 1), at("c1", 2), at("c2", 1), at("c2", 2)])).toEqual({ "placement:c2:1": "b", "placement:c2:2": "b" });
    expect(own({ "placement:c2:1": "b", "placement:c2:2": "b" }, [at("c2", 1), at("c2", 2)], [at("c2", 2)])).toEqual({ "placement:c2:2": "b" });
    // No day for a moment: the link waits, unless the channel itself is gone.
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1)], [])).toEqual({ "placement:c2:1": "b" });
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1)], [at("c2", 3)])).toEqual({ "placement:c2:3": "b" });
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1)], [], ["c1"])).toEqual({});
    // Several days with different links, or one without: nobody knows which goes to the new day.
    expect(own({ "placement:c2:1": "b", "placement:c2:2": "a" }, [at("c2", 1), at("c2", 2)], [at("c2", 3)])).toEqual({});
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1), at("c2", 2)], [at("c2", 1), at("c2", 2), at("c2", 3)])).toEqual({ "placement:c2:1": "b" });
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1), at("c2", 2)], [])).toEqual({});
    // A draft opened without a day: the window has not seen the publication, or has shown another one before.
    expect(own({ "placement:c2:1": "b" }, [], [])).toEqual({ "placement:c2:1": "b" });
    expect(own({ "placement:c2:1": "b" }, [], [at("c1", 3), at("c2", 3)])).toEqual({ "placement:c2:3": "b" });
    expect(own({ "placement:c2:1": "b" }, [at("c2", 9)], [])).toEqual({ "placement:c2:1": "b" });
    expect(own({ "placement:c2:1": "b" }, [], [], ["c1"])).toEqual({});
    const same = { ...chosen, own: { "placement:c2:1": "b" } };
    expect(followOwnLinks(same, [at("c2", 1)], [at("c2", 1)], ["c2"])).toBe(same);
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
