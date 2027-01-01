import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { renderAdSaleInviteLink } from "../../ad-sale-invite-template";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";
import { CreativePost } from "./creative-post";

const api = vi.hoisted(() => ({ list: vi.fn(), links: vi.fn(), catalog: vi.fn() }));
vi.mock("@/lib/api", async original => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, promosApi: { ...actual.promosApi, listPage: api.list, leadTypeCatalog: api.catalog },
    telegramAdSalesApi: { ...actual.telegramAdSalesApi, listAdvertiserLinks: api.links } };
});

const promo = (id: string, title: string, text: string, more: object = {}) =>
  ({ id, title, text, imageUrls: [], buttonRows: [], leadTypes: [], advertiserId: null, ...more });
beforeEach(() => {
  api.catalog.mockResolvedValue([{ name: "Кулинария", iconId: "i", iconPresentation: { type: "unicode", value: "🍲" }, color: "#f97316" }]);
  api.list.mockResolvedValue({ items: [
    promo("food", "Food", "Join https://t.me/+old", { leadTypes: ["Кулинария"] }),
    promo("sport", "Sport", "Run https://t.me/+one or https://t.me/two", { leadTypes: ["Спорт"] }),
    promo("own", "Dima only", "Own https://t.me/+own", { advertiserId: "dima" }),
  ] });
  api.links.mockResolvedValue([{ id: "link-1", url: "t.me/+client", channelName: "Client" },
    { id: "link-2", url: "t.me/+second", channelName: "Second" }]);
});

function Picker({ mixed = false }: { mixed?: boolean }) {
  const [draft, setDraft] = useState<PlacementManagedPostDraft | null>(null);
  const [linkId, setLinkId] = useState("link-1");
  const [queries] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={queries}>
    <button type="button" onClick={() => setLinkId("link-2")}>Other link</button>
    <output data-testid="post">{`${draft?.promoId ?? ""}|${draft?.text ?? ""}`}</output>
    <CreativePost workspaceId="workspace-1" client={{ advertiserId: "dima", linkId, mixed }} draft={draft} onChoose={setDraft} />
  </QueryClientProvider>;
}
const post = () => screen.getByTestId("post").textContent;
const open = async () => {
  await waitFor(() => expect(screen.getByRole("button", { name: "Saved creative" })).toBeEnabled());
  await waitFor(() => expect(api.links).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "Saved creative" }));
};
const choose = async (name: string) => { await open(); fireEvent.click(await screen.findByRole("option", { name: new RegExp(`^${name}`) })); };
const options = () => screen.getAllByRole("option").map(item => item.querySelector(":scope > span:not(.justify-end):not([aria-hidden])")?.textContent).filter(Boolean);

it("asks the server for this client's creatives, shows theirs first and filters the rest by type", async () => {
  renderWithI18n(<Picker />);
  await open();
  expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ isLeads: true, forAdvertiserId: "dima", archived: false }));
  expect(options().slice(-3)).toEqual(["Dima only", "Food", "Sport"]);
  fireEvent.click(screen.getByRole("button", { name: "Saved creative" }));
  fireEvent.click(screen.getByRole("button", { name: "Спорт" }));
  await open();
  expect(options().slice(-2)).toEqual(["Dima only", "Sport"]);
  expect(options()).not.toContain("Food");
});

it("shows each creative's emoji and its type in the type's color, in the list, the filter and the chosen value", async () => {
  api.list.mockResolvedValue({ items: [promo("food", "Food", "Join https://t.me/+old", { leadTypes: ["Кулинария"], iconPresentation: { type: "unicode", value: "🥕" } })] });
  renderWithI18n(<Picker />);
  const filled = (parent: HTMLElement) => parent.querySelector('[data-promo-type="Кулинария"]');
  await waitFor(() => expect(filled(screen.getByRole("button", { name: "Кулинария" }))).toHaveStyle({ backgroundColor: "#f97316", color: "#ffffff" }));
  await open();
  const option = screen.getByRole("option", { name: /Food/ });
  expect(option).toHaveTextContent("🥕");
  expect(option).toHaveTextContent("🍲");
  expect(filled(option)).toHaveStyle({ backgroundColor: "#f97316" });
  fireEvent.click(option);
  const field = screen.getByRole("button", { name: /Saved creative/ });
  await waitFor(() => expect(filled(field)).toHaveStyle({ backgroundColor: "#f97316" }));
  expect(field).toHaveTextContent("🥕");
});

it("puts the client's link instead of the only link of the creative, and remembers the creative", async () => {
  renderWithI18n(<Picker />);
  await choose("Food");
  await waitFor(() => expect(post()).toBe("food|Join https://t.me/+client"));
});

it("replaces all creative destinations", async () => {
  renderWithI18n(<Picker />);
  await choose("Sport");
  expect(post()).toBe("sport|Run https://t.me/+client or https://t.me/+client");
});

it("copies no creative into a post shared by placements with different links", async () => {
  renderWithI18n(<Picker mixed />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Turn on separate posts");
  expect(screen.getByRole("button", { name: "Saved creative" })).toBeDisabled();
});

it("never sends the creative's id as part of the post", () => {
  const draft = { title: "t", text: "x", imageUrls: [], buttonRows: [], promoId: "food", creativeFor: "dima|a", creativeLink: "https://t.me/+a" };
  for (const own of ["promoId", "creativeFor", "creativeLink"]) expect(renderAdSaleInviteLink(draft, "")).not.toHaveProperty(own);
});

it("asks for the creative again after the client's link changes, and then puts the new one", async () => {
  renderWithI18n(<Picker />);
  await choose("Food");
  fireEvent.click(screen.getByRole("button", { name: "Other link" }));
  expect(screen.getByText(/choose the creative again/)).toBeVisible();
  await choose("Food");
  await waitFor(() => expect(post()).toBe("food|Join https://t.me/+second"));
  expect(screen.queryByText(/choose the creative again/)).toBeNull();
});

it("copies no creative before the client's link is read", async () => {
  api.links.mockReturnValue(new Promise(() => {}));
  renderWithI18n(<Picker />);
  await waitFor(() => expect(api.list).toHaveBeenCalled());
  await act(() => new Promise(resolve => setTimeout(resolve, 30)));
  expect(screen.getByRole("button", { name: "Saved creative" })).toBeDisabled();
});

it("says so and copies nothing when the client's link could not be read", async () => {
  api.links.mockRejectedValue(new Error("offline"));
  renderWithI18n(<Picker />);
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
  expect(screen.getByRole("button", { name: "Saved creative" })).toBeDisabled();
});

it("reads every page, so a creative pinned to the client is never left out", async () => {
  api.list.mockImplementation(async ({ page }: { page: number }) => ({ pagination: { totalPages: 2 },
    items: page === 1 ? [promo("food", "Food", "Join https://t.me/+old")] : [promo("late", "Dima late", "Own https://t.me/+own", { advertiserId: "dima" })] }));
  renderWithI18n(<Picker />);
  await open();
  expect(options()).toContain("Dima late");
});

it.each([["text", { text: "Go https://example.com/offer" }, "site|Go https://t.me/+client"],
  ["button", { text: "Go", buttonRows: [[{ text: "Open", url: "https://example.com/offer" }]] }, "site|Go"]])(
  "replaces another site in the %s", async (_, more, after) => {
    api.list.mockResolvedValue({ items: [promo("site", "Site", "", more)] });
    renderWithI18n(<Picker />);
    await choose("Site");
    expect(post()).toBe(after);
    expect(screen.queryByRole("button", { name: "https://example.com/offer" })).toBeNull();
  });

it("says that a creative without any address has no link of the client, and which one to add", async () => {
  api.list.mockResolvedValue({ items: [promo("bare", "Bare", "Just text")] });
  renderWithI18n(<Picker />);
  await choose("Bare");
  expect(screen.getByRole("alert")).toHaveTextContent("https://t.me/+client");
});
