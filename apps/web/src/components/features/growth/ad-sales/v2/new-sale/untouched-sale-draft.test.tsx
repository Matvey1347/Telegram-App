import "@/components/ui/v2/dialog-test";
import type { ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { AdSaleModal } from "../../ad-sale-modal";
import { useAdSaleModalController } from "../../ad-sale-modal-controller";
import { normalizeAdSaleModalDraft, type AdSaleModalDraft } from "../../ad-sale-modal-draft";
import { createPlacementDraft } from "../../ad-sale-placement-draft";

const api = vi.hoisted(() => ({ listAdvertisers: vi.fn(), listProductsByChannels: vi.fn(), availability: vi.fn(), findCheckoutAttempt: vi.fn() }));
const auth = vi.hoisted(() => ({ role: "owner" }));
const members = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "workspace-1", role: auth.role } }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: api, workspaceMembersApi: members,
  workspacesApi: { list: async () => [{ id: "workspace-1", access: { isOwner: true, permissionKeys: [] } }] },
  telegramPublicationSchedulesApi: { occurrencesByChannels: async () => ({ "channel-1": [{ slotId: "a", kind: "AD", state: "AVAILABLE", time: "18:10", timezone: "UTC", scheduledAt: "2026-06-15T18:10:00.000Z" }] }) },
}));

type Props = ComponentProps<typeof AdSaleModal>;
type Design = "v2" | "classic";
const product = { id: "a-24", name: "1/24", currency: "UAH", defaultPricingMode: "CPM", defaultCpm: "100", minimumPrice: "100", estimatedViews: 100, estimatedPrice: "100" };
const accounts = [{ id: "account-1", name: "Main", currency: "UAH", isActive: true }] as never;
/** The price list answers with other figures than the format promised. */
const quotes = vi.fn(async (requests: { requestId: string }[]) =>
  ({ items: requests.map(({ requestId }) => ({ requestId, quote: { expectedViews: 250, targetCpm: "120", recommendedPrice: "170.5", minimumPrice: "90", warnings: [] } })) }));

function sale(design: Design, more: Partial<Props> = {}) {
  const props: Props = {
    open: true, onClose: vi.fn(), accounts, channels: [{ id: "channel-1", title: "City", currentSubscribersCount: 1200 }] as never, networks: [],
    productsByChannelId: { "channel-1": [product] } as never, defaultCurrency: "UAH", workspaceTimezone: "UTC",
    onLoadPublishedPosts: vi.fn().mockResolvedValue([]), onRequestQuotePreview: quotes as never,
    onSearchAdvertisers: vi.fn().mockResolvedValue([]), onSubmit: vi.fn().mockResolvedValue({ sale: {} }), ...more,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (next: Partial<Props> = {}) => <AppearanceProvider initialAppearance={{ design, theme: "light" }}><QueryClientProvider client={client}><AdSaleModal {...props} {...next} /></QueryClientProvider></AppearanceProvider>;
  const view = renderWithI18n(tree());
  return { ...view, change: (next: Partial<Props>) => view.rerender(tree(next)) };
}
const drafts = () => (JSON.parse(localStorage.getItem("telegram-ad-sales:draft:workspace-1") ?? "{}") as { drafts?: { id: string; form: { advertiserContact: string; assignedMemberId?: string; paymentDate?: string } }[] }).drafts ?? [];
/** Everything the window fills in by itself is there: the seller, the account and, with a channel, its price. */
async function filled(priced: boolean) {
  await waitFor(() => expect(members.select).toHaveBeenCalled());
  if (priced) await waitFor(() => expect(quotes).toHaveBeenCalled());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
}
const slot = { initialChannelId: "channel-1", initialScheduledAt: "2026-06-16T14:00:00.000Z", initialTime: "14:00" };
const saved = [{ id: "draft-1", title: "Unfinished", createdAt: "2026-06-14T10:00:00Z", updatedAt: "2026-06-14T10:00:00Z", payload: {
  advertiserContact: "@newclient", advertiserTelegram: "@newclient", accountId: "account-1", channelSelectionMode: "channels", selectedChannelIds: ["channel-1"],
  placementDates: ["2026-06-16"], placementDateRange: { from: "2026-06-16", to: "2026-06-16" }, networkPricingMode: "total", networkTotalPrice: "170.5",
  placements: [createPlacementDraft({ channelId: "channel-1", date: "2026-06-16", time: "14:00", timezone: "UTC", product: product as never })] } }] as never;

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); auth.role = "owner";
  localStorage.setItem("selected-workspace-id", "workspace-1");
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-06-15T10:00:00.000Z"));
  quotes.mockClear();
  members.select.mockReset().mockResolvedValue([{ id: "member-1", isCurrentUser: true, user: { name: "Sam" } }]);
  api.listAdvertisers.mockResolvedValue({ items: [] }); api.listProductsByChannels.mockResolvedValue({ "channel-1": [product] });
  api.findCheckoutAttempt.mockResolvedValue({ recorded: false, saleId: null });
});

const openings: [string, Partial<Props>][] = [
  ["empty", {}], ["on a pressed slot", slot], ["on a channel without a time", { initialChannelId: "channel-1" }],
  ["for a repeat client", { initialAdvertiser: { id: "older", displayName: "Older", telegramUsername: "@Older", totalSalesCount: 2 } as never }],
  ["for a client", { initialAdvertiser: { id: "older", displayName: "Older", telegramUsername: "@older" } as never }],
];
it.each((["v2", "classic"] as const).flatMap(design => openings.map(([name, props]) => [design, name, props] as const)))(
  "the %s window opened %s leaves no draft while nobody answered anything, also when it is opened again", async (design, _name, props) => {
    // The accounts come after the window, as on a page opened by a link.
    const view = sale(design, { ...props, accounts: [] });
    view.change({ ...props, accounts });
    await filled(Boolean(props.initialChannelId));
    expect(drafts()).toEqual([]);
    view.change({ ...props, open: false });
    view.change(props);
    await filled(false);
    expect(drafts()).toEqual([]);
    expect(screen.queryByRole("button", { name: /Continue draft/ })).toBeNull();
  });

it.each(["v2", "classic"] as const)("the %s window lists a saved draft alone, however late the list is opened", async design => {
  sale(design, { savedDrafts: saved });
  await filled(false);
  fireEvent.click(await screen.findByRole("button", { name: /saved drafts/i }));
  expect(await screen.findAllByRole("button", { name: /Continue draft/ })).toHaveLength(1);
});

it("takes nothing the window fills in for an answer when the list is opened before that is on the screen", async () => {
  const client = new QueryClient(), none = async () => ({ items: [] }) as never;
  const props = { open: true, onClose: vi.fn(), accounts, channels: [], networks: [], productsByChannelId: { "channel-1": [product] } as never, defaultCurrency: "UAH", workspaceTimezone: "UTC",
    initialChannelId: "channel-1", onLoadPublishedPosts: none, onRequestQuotePreview: none, onSearchAdvertisers: none, onSubmit: none };
  const { result } = renderHook(() => useAdSaleModalController(props, { clientByName: true }), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  // The members have come, and «Saved drafts» is pressed before the next render: on a slow machine that is a visible while.
  act(() => { result.current.fillSeller("member-1"); result.current.showDraftPicker(); });
  expect(result.current.assignedMemberId).toBe("member-1");
  expect(drafts()).toEqual([]);
  // The same for the window's rule that leaves the seller of an opened draft to the default.
  const [{ payload }] = saved as { payload: AdSaleModalDraft }[];
  act(() => result.current.restoreDraft({ ...normalizeAdSaleModalDraft(payload)!, sellerChosen: true }));
  act(() => { result.current.dropSellerChoice(); result.current.showDraftPicker(); });
  expect(drafts()).toEqual([]);
});

it.each(["v2", "classic"] as const)("the %s window leaves no draft when the formats of its channel come after it has opened", async design => {
  let come!: () => void;
  api.listProductsByChannels.mockReturnValue(new Promise(resolve => { come = () => resolve({ "channel-1": [product, { ...product, id: "a-48", name: "1/48" }] }); }));
  sale(design, { initialChannelId: "channel-1", productsByChannelId: {}, savedDrafts: saved });
  await filled(false);
  await act(async () => { come(); });
  await filled(true);
  expect(drafts()).toEqual([]);
  await press(/saved drafts/i);
  await waitFor(() => expect(rows()).toHaveLength(1));
});

it("keeps the draft when the format the window filled in late is chosen by hand after another one", async () => {
  let come!: () => void;
  api.listProductsByChannels.mockReturnValue(new Promise(resolve => { come = () => resolve({ "channel-1": [product, { ...product, id: "a-48", name: "1/48" }] }); }));
  sale("v2", { initialChannelId: "channel-1", productsByChannelId: {} });
  await filled(false);
  await act(async () => { come(); });
  await filled(true);
  expect(drafts()).toEqual([]);
  await press(/^Next/);
  // The step window drops a click that follows a move too soon; it counts real time.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
  await press(/48/);
  await waitFor(() => expect(drafts()).toHaveLength(1));
  await press(/24/);
  await filled(true);
  expect(drafts().map(draft => (draft.form as unknown as AdSaleModalDraft).placements[0].productId)).toEqual(["a-24"]);
});

it.each(["v2", "classic"] as const)("the %s window keeps the draft from the first answer on", async design => {
  const view = sale(design);
  await filled(false);
  fireEvent.change(design === "v2" ? screen.getByRole("textbox", { name: /Client/ }) : screen.getByRole("textbox", { name: "Telegram username" }), { target: { value: "@newclient" } });
  await waitFor(() => expect(drafts()).toHaveLength(1));
  view.unmount();
  sale(design);
  expect(await screen.findByRole("button", { name: /Continue draft/ })).toBeVisible();
});

const rows = () => screen.queryAllByRole("button", { name: /Continue draft/ });
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));
const answer = async (design: Design, client: string) => {
  fireEvent.change(await screen.findByRole("textbox", { name: design === "v2" ? /Client/ : "Telegram username" }), { target: { value: client } });
  await waitFor(() => expect(drafts().map(draft => draft.form.advertiserContact)).toContain(client));
};
/** A saved draft is continued, an answer changes, and the tab is closed before anything is saved. */
async function changedCopy(design: Design, props: Partial<Props>) {
  const first = sale(design, props);
  await filled(false);
  await press(/saved drafts/i);
  await press(/Continue draft/);
  // Continued and not changed, it is the saved draft and nothing else: no copy, also for a draft without a payment day.
  await filled(true);
  expect(drafts()).toEqual([]);
  if (design === "v2") await press("Step 1");
  await answer(design, "@renamed");
  first.unmount();
  sale(design, props);
  await filled(false);
}

it.each(["v2", "classic"] as const)("the %s window shows a saved draft and its changed copy as one draft, and saves it as the same one", async design => {
  const onSaveDraft = vi.fn().mockResolvedValue("draft-1"), onDeleteSavedDraft = vi.fn();
  await changedCopy(design, { savedDrafts: saved, onSaveDraft, onDeleteSavedDraft });
  expect(drafts().map(draft => draft.id)).toEqual(["draft-1"]);
  expect(rows().map(row => row.getAttribute("aria-label"))).toEqual(["Continue draft @renamed"]);
  await press("Create new");
  await press(/saved drafts/i);
  // The copy holds what was typed after the last save, so it is the one shown.
  await waitFor(() => expect(rows().map(row => row.getAttribute("aria-label"))).toEqual(["Continue draft @renamed"]));
  await press(/Continue draft/);
  if (design === "v2") await press("Cancel");
  await press("Save draft");
  await waitFor(() => expect(onSaveDraft).toHaveBeenCalledWith(expect.objectContaining({ advertiserContact: "@renamed" }), "draft-1"));
  expect(onDeleteSavedDraft).not.toHaveBeenCalled();
});

it.each(["v2", "classic"] as const)("the %s window deletes such a draft whole, and only when asked", async design => {
  const onDeleteSavedDraft = vi.fn();
  await changedCopy(design, { savedDrafts: saved, onDeleteSavedDraft });
  expect(onDeleteSavedDraft).not.toHaveBeenCalled();
  await press(/Delete draft/);
  expect(onDeleteSavedDraft).toHaveBeenCalledWith("draft-1");
  await waitFor(() => expect(drafts()).toEqual([]));
});

it.each(["v2", "classic"] as const)("the %s window keeps two drafts of one client apart", async design => {
  const first = sale(design);
  await filled(false);
  await answer(design, "@newclient");
  first.unmount();
  sale(design, { savedDrafts: saved });
  await press("Create new");
  await press(/saved drafts/i);
  await waitFor(() => expect(rows()).toHaveLength(2));
  expect(drafts()).toHaveLength(1);
});

it("the classic window keeps one draft after «Save draft»: the saved one and its copy here", async () => {
  const onSaveDraft = vi.fn().mockResolvedValue("draft-9");
  const view = sale("classic", { onSaveDraft });
  await filled(false);
  await answer("classic", "@newclient");
  await press("Save draft");
  await waitFor(() => expect(drafts().map(draft => draft.id)).toEqual(["draft-9"]));
  view.change({ onSaveDraft, savedDrafts: [{ ...(saved as { id: string }[])[0], id: "draft-9", payload: onSaveDraft.mock.calls[0][0] }] as never });
  await press(/saved drafts/i);
  await waitFor(() => expect(rows()).toHaveLength(1));
});

/** The list of saved drafts has not answered yet when the copy in this browser is continued, and it answers later. */
it.each(["v2", "classic"] as const)("the %s window knows the saved draft of a copy before the list has loaded", async design => {
  const onSaveDraft = vi.fn().mockResolvedValue("draft-1");
  await changedCopy(design, { savedDrafts: saved });
  cleanup();
  sale(design, { savedDrafts: [], onSaveDraft });
  await press(/Continue draft/);
  if (design === "v2") await press("Cancel");
  await press("Save draft");
  await waitFor(() => expect(onSaveDraft).toHaveBeenCalledWith(expect.anything(), "draft-1"));
});

it.each(["v2", "classic"] as const)("the %s window deletes a copy with its saved draft before the list has loaded", async design => {
  const onDeleteSavedDraft = vi.fn();
  await changedCopy(design, { savedDrafts: saved });
  cleanup();
  sale(design, { savedDrafts: [], onDeleteSavedDraft });
  await press(/Delete draft/);
  expect(onDeleteSavedDraft).toHaveBeenCalledWith("draft-1");
});

const withoutSeller = [{ ...(saved as { payload: object }[])[0], payload: { ...(saved as { payload: object }[])[0].payload, assignedMemberId: "" } }] as never;

it.each(["v2", "classic"] as const)("the %s window keeps a seller chosen by hand in a draft that had none", async design => {
  members.select.mockResolvedValue([{ id: "member-1", isCurrentUser: true, user: { name: "Sam" } }, { id: "member-2", user: { name: "Kim" } }]);
  sale(design, { savedDrafts: withoutSeller });
  await filled(false);
  await press(/saved drafts/i);
  await press(/Continue draft/);
  await filled(true);
  if (design === "v2") await press("Step 1");
  // The step window drops a click that follows a move too soon; it counts real time.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: design === "v2" ? "Sold by" : /Sam/ }));
  await user.click(await screen.findByRole("option", { name: /Kim/ }));
  await waitFor(() => expect(drafts().map(draft => draft.form.assignedMemberId)).toEqual(["member-2"]));
});

it.each(["owner", "member"])("makes no copy of a saved draft without a seller opened by the %s", async role => {
  auth.role = role;
  sale("v2", { savedDrafts: withoutSeller });
  await filled(false);
  await press(/saved drafts/i);
  await press(/Continue draft/);
  await filled(true);
  expect(drafts()).toEqual([]);
});

it("the classic window makes no copy of a draft saved by the v2 one with a chosen seller", async () => {
  const [row] = withoutSeller as { payload: object }[];
  sale("classic", { savedDrafts: [{ ...row, payload: { ...row.payload, assignedMemberId: "member-1", sellerChosen: true } }] as never });
  await filled(false);
  await press(/saved drafts/i);
  await press(/Continue draft/);
  await filled(true);
  expect(drafts()).toEqual([]);
});

it("keeps a payment day changed in a draft that was saved without one", async () => {
  sale("classic", { savedDrafts: saved });
  await filled(false);
  await press(/saved drafts/i);
  await press(/Continue draft/);
  await filled(true);
  expect(drafts()).toEqual([]);
  fireEvent.click(await screen.findByRole("button", { name: "Select Payment date" }));
  fireEvent.click((await screen.findAllByRole("button", { name: "10" }))[0]);
  await waitFor(() => expect(drafts().map(draft => draft.form.paymentDate)).toEqual(["2026-06-10"]));
});

/** The server keeps one draft per author: saving a new one overwrites the saved one and answers with its id. */
function savingLate() {
  let answered!: () => void;
  const onSaveDraft = vi.fn(() => new Promise<string>(resolve => { answered = () => resolve("draft-1"); }));
  return { onSaveDraft, answer: () => act(async () => { answered(); }) };
}
const kept = () => drafts().map(draft => [draft.id === "draft-1" ? "draft-1" : "own", draft.form.advertiserContact]).sort();

it.each([["before", "@second"], ["after", "@second"]])("the classic window keeps both forms when the saved draft is edited %s a new one is saved over it", async (when, client) => {
  const server = savingLate();
  sale("classic", { savedDrafts: saved, onSaveDraft: server.onSaveDraft });
  await filled(false);
  await answer("classic", "@first");
  await press("Save draft");
  await press("Back to saved drafts");
  await press(/Continue draft (Unfinished|@newclient)/);
  await filled(true);
  if (when === "before") await answer("classic", client);
  await server.answer();
  if (when === "after") await answer("classic", client);
  await waitFor(() => expect(kept()).toEqual([["draft-1", "@first"], ["own", "@second"]]));
});

it("the classic window keeps the saved draft that was on the screen untouched while a new one was saved over it", async () => {
  const server = savingLate();
  sale("classic", { savedDrafts: saved, onSaveDraft: server.onSaveDraft });
  await filled(false);
  await answer("classic", "@first");
  await press("Save draft");
  await press("Back to saved drafts");
  await press(/Continue draft (Unfinished|@newclient)/);
  await filled(true);
  await server.answer();
  await waitFor(() => expect(kept()).toEqual([["draft-1", "@first"], ["own", "@newclient"]]));
});

/** What this browser knows by the id of a draft: the sale sent from it and the post it waits for. */
const attempts = () => Object.fromEntries((JSON.parse(localStorage.getItem("telegram-ad-sale:sent-attempts:workspace-1") ?? "[]") as { key: string; draftIds: string[] }[]).map(({ key, draftIds }) => [key, draftIds]));
const IMPORT = "telegram-system-bot-post-import:workspace-1:single:ad-sale:";
const waits = () => Object.fromEntries(Object.keys(localStorage).filter(key => key.startsWith(IMPORT) && !/:(owner|row)$/.test(key)).map(key => [localStorage.getItem(key), key.slice(IMPORT.length)]));
const known = (list: [name: string, id: string][]) => {
  localStorage.setItem("telegram-ad-sale:sent-attempts:workspace-1", JSON.stringify(list.map(([name, id]) => ({ key: `key-${name}`, draftIds: [id], sent: "sent", at: Date.now() }))));
  for (const [name, id] of list) for (const [end, value] of [["", `post-${name}`], [":owner", `ad-sale:${id}`], [":row", "all"]]) localStorage.setItem(`${IMPORT}${id}${end}`, value);
};

it("leaves the draft on the screen its own sent sale and awaited post when another one is saved over it", async () => {
  const server = savingLate();
  sale("classic", { savedDrafts: saved, onSaveDraft: server.onSaveDraft, systemBotWorkspaceId: "workspace-1" });
  await filled(false);
  await answer("classic", "@first");
  const first = drafts()[0].id;
  known([["first", first], ["second", "draft-1"], ["other", "elsewhere"]]);
  await press("Save draft");
  // The step window sent it, so it goes to the workspace with the key it was sent under.
  expect(server.onSaveDraft).toHaveBeenCalledWith(expect.objectContaining({ checkoutKey: "key-first" }), undefined);
  await press("Back to saved drafts");
  await press(/Continue draft (Unfinished|@newclient)/);
  await filled(true);
  await answer("classic", "@second");
  await server.answer();
  await waitFor(() => expect(kept()).toEqual([["draft-1", "@first"], ["own", "@second"]]));
  const second = drafts().find(draft => draft.id !== "draft-1")!;
  expect(attempts()).toEqual({ "key-first": [first, "draft-1"], "key-second": [second.id], "key-other": ["elsewhere"] });
  expect(waits()).toEqual({ "post-first": "draft-1", "post-second": second.id, "post-other": "elsewhere" });
  expect(localStorage.getItem(`${IMPORT}${second.id}:owner`)).toBe(`ad-sale:${second.id}`);
  expect((second.form as { checkoutKey?: string }).checkoutKey).toBeUndefined();
  expect((drafts().find(draft => draft.id === "draft-1")!.form as { checkoutKey?: string }).checkoutKey).toBe("key-first");
});

it("the classic window keeps the link of a draft whose save was answered on the list of drafts", async () => {
  const server = savingLate();
  const view = sale("classic");
  await filled(false);
  await answer("classic", "@first");
  view.unmount();
  sale("classic", { onSaveDraft: server.onSaveDraft });
  await press("Continue draft @first");
  await press("Save draft");
  await press("Back to saved drafts");
  await server.answer();
  await press("Continue draft @first");
  await press("Save draft");
  await waitFor(() => expect(server.onSaveDraft).toHaveBeenLastCalledWith(expect.objectContaining({ advertiserContact: "@first" }), "draft-1"));
});

/** A draft deleted elsewhere was saved anew: the payload still names the old row. */
it.each(["v2", "classic"] as const)("the %s window deletes a saved draft by its own row, whatever its payload names", async design => {
  const onDeleteSavedDraft = vi.fn();
  const row = (saved as { payload: object }[])[0];
  sale(design, { savedDrafts: [{ ...row, id: "draft-2", payload: { ...row.payload, savedDraftId: "draft-1" } }] as never, onDeleteSavedDraft });
  await filled(false);
  await press(/saved drafts/i);
  await press(/Delete draft/);
  expect(onDeleteSavedDraft).toHaveBeenCalledWith("draft-2");
});

it("the v2 window parts a copy from the server draft that another one was saved over", async () => {
  const onSaveDraft = vi.fn().mockResolvedValue("draft-1"), onDeleteSavedDraft = vi.fn();
  await changedCopy("v2", { savedDrafts: saved, onSaveDraft, onDeleteSavedDraft });
  await press("Create new");
  await filled(false);
  await answer("v2", "@second");
  await press("Cancel");
  await press("Save draft");
  await waitFor(() => expect(kept()).toEqual([["own", "@renamed"]]));
  cleanup();
  sale("v2", { savedDrafts: saved, onDeleteSavedDraft });
  fireEvent.click((await screen.findAllByRole("button", { name: /Delete draft/ }))[0]);
  expect(onDeleteSavedDraft).not.toHaveBeenCalled();
});

it("the classic window records the sale only after the draft on its way is saved, and then removes it", async () => {
  const server = savingLate(), onDeleteSavedDraft = vi.fn(), onSubmit = vi.fn().mockResolvedValue({ sale: {} });
  sale("classic", { ...slot, onSaveDraft: server.onSaveDraft, onDeleteSavedDraft, onSubmit });
  await filled(true);
  await answer("classic", "@first");
  const create = screen.getByRole("button", { name: "Create sale" });
  await waitFor(() => expect(create).toBeEnabled());
  await press("Save draft");
  expect(create).toBeDisabled();
  await server.answer();
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  await waitFor(() => expect(onDeleteSavedDraft).toHaveBeenCalledWith("draft-1", undefined));
});
