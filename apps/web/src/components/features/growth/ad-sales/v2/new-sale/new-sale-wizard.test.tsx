import "@/components/ui/v2/dialog-test";
import type { ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { AdSaleModal } from "../../ad-sale-modal";
import { createPlacementDraft } from "../../ad-sale-placement-draft";
import type { SalePlacementDraft } from "../../ad-sale-types";

// The whole window is walked through: on a loaded machine a step may take longer than the default second.
configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 20_000 });

const api = vi.hoisted(() => ({ listAdvertisers: vi.fn(), listProductsByChannels: vi.fn(), availability: vi.fn() }));
const schedule = vi.hoisted(() => ({ occurrencesByChannels: vi.fn() }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales", useRouter: () => ({ push }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: api, telegramPublicationSchedulesApi: schedule,
  workspaceMembersApi: { select: async () => [{ id: "member-1", isCurrentUser: true, user: { name: "Sam" } }] },
  workspacesApi: { list: async () => [{ id: "workspace-1", access: { isOwner: true, permissionKeys: [] } }] },
}));

type Props = ComponentProps<typeof AdSaleModal>;
const buyer = (id: string, name: string, lastPurchaseAt: string | null) =>
  ({ id, displayName: name, telegramUsername: `@${id}`, totalSalesCount: lastPurchaseAt ? 2 : 0, lastPurchaseAt });
const product = (id: string, name: string, price: string) =>
  ({ id, name, currency: "UAH", defaultPricingMode: "CPM", defaultCpm: "100", minimumPrice: price, estimatedViews: 100, estimatedPrice: price });
const products = { "channel-1": [product("a-24", "1/24", "100"), product("a-48", "2/48", "150")], "channel-2": [product("b-24", "1/24", "300")] };

function renderSale(overrides: Partial<Props> = {}, design: "v2" | "classic" = "v2") {
  const props: Props = {
    open: true, onClose: vi.fn(),
    accounts: [{ id: "account-1", name: "Main", currency: "UAH", isActive: true }, { id: "account-2", name: "Cash", currency: "UAH", isActive: true }] as never,
    channels: [{ id: "channel-1", title: "City", currentSubscribersCount: 1200 }, { id: "channel-2", title: "News", currentSubscribersCount: 800 }] as never,
    networks: [{ id: "network-1", name: "Local", channels: [{ id: "channel-1" }, { id: "channel-2" }] }] as never,
    productsByChannelId: products as never, defaultCurrency: "UAH", workspaceTimezone: "UTC",
    onLoadPublishedPosts: vi.fn().mockResolvedValue([{ id: "post-1", title: "Old ad", publishedAt: "2026-06-15T09:30:00.000Z" }]),
    onRequestQuotePreview: vi.fn(async (requests: { requestId: string; telegramAdProductId?: string }[]) => ({ items: requests.map(request => {
      const price = Object.values(products).flat().find(item => item.id === request.telegramAdProductId)?.estimatedPrice ?? "100";
      return { requestId: request.requestId, quote: { expectedViews: 100, targetCpm: "100", recommendedPrice: price, minimumPrice: price, warnings: [] } };
    }) })) as never,
    onSearchAdvertisers: vi.fn().mockResolvedValue([]), onSubmit: vi.fn().mockResolvedValue({ sale: {} }), ...overrides,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderWithI18n(<AppearanceProvider initialAppearance={{ design, theme: "light" }}><QueryClientProvider client={client}><AdSaleModal {...props} /></QueryClientProvider></AppearanceProvider>);
  return { ...view, props };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** The window ignores a second tap for 350 ms after a new question. */
async function next(name: string | RegExp = /^Next/) {
  vi.advanceTimersByTime(400);
  fireEvent.click(button(name));
  vi.advanceTimersByTime(400);
}
async function question(name: string) {
  const heading = await screen.findByRole("heading", { name });
  vi.advanceTimersByTime(400);
  return heading;
}

/** The time question is not left before the taken places are known. */
const timesKnown = () => waitFor(() => expect(screen.queryByText("Checking which times are free…")).toBeNull());

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("selected-workspace-id", "workspace-1");
  vi.useFakeTimers({ toFake: ["Date", "performance"] });
  vi.setSystemTime(new Date("2026-06-15T10:00:00.000Z"));
  api.listAdvertisers.mockResolvedValue({ items: [buyer("newbie", "Newbie", null), buyer("older", "Older", "2026-05-01"), buyer("latest", "Latest", "2026-06-10")] });
  api.listProductsByChannels.mockResolvedValue(products);
  const slot = (time: string, state = "AVAILABLE") => ({ slotId: time, kind: "AD", state, time, timezone: "UTC", scheduledAt: `2026-06-15T${time}:00.000Z` });
  // 18:00 is sold in one of the channels, so it is not a common free time.
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [slot("14:00"), slot("18:00")], "channel-2": [slot("14:00"), slot("18:00", "OCCUPIED")] });
});
afterEach(() => { vi.useRealTimers(); });

it("sells to a recent buyer: network, common free time, amount, account, and shows it all before saving", async () => {
  const user = userEvent.setup(), { props } = renderSale();
  const recent = await screen.findByRole("region", { name: "Recent buyers" });
  expect(within(recent).getAllByRole("button").map(row => row.textContent)).toEqual([expect.stringContaining("Latest"), expect.stringContaining("Older"), expect.stringContaining("Newbie")]);
  await waitFor(() => expect(button("Sam")).toBeInTheDocument());
  await user.click(within(recent).getByRole("button", { name: /Latest/ }));
  await question("In which channels?");
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("Choose at least one channel");
  await user.click(button(/^Local/));
  await next("Next: 2 channels");
  await question("When and for how long?");
  // 18:00 is sold in one of the channels, so only 14:00 is offered and chosen.
  await waitFor(() => expect(button("14:00")).toHaveAttribute("aria-pressed", "true"));
  expect(screen.queryByRole("button", { name: "18:00" })).toBeNull();
  await next();
  await question("How much is it?");
  const amount = screen.getByRole("textbox", { name: "Amount" });
  await waitFor(() => expect(amount).toHaveValue("400"));
  fireEvent.change(amount, { target: { value: "380" } });
  await user.click(button("Account"));
  await user.click(await screen.findByRole("option", { name: /Cash/ }));
  await next();
  await question("Where is the post?");
  expect(screen.getAllByRole("radio").map(item => item.textContent)[0]).toContain("From the bot");
  await next();
  await question("Review");
  expect(screen.getByText("Local: 2 channels")).toBeVisible();
  expect(screen.getByText("Today 14:00 · 1/24")).toBeVisible();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({
    advertiserId: "latest", advertiserTelegram: "@latest", createAdvertiser: false, origin: "REPEAT", assignedMemberId: "member-1", financeSkipped: false,
    accountId: "account-2", paymentAmount: 380, paymentCurrency: "UAH", priceAllocation: { mode: "PROPORTIONAL_BY_AUDIENCE", totalAmount: 380 },
    placements: [{ channelId: "channel-1", productId: "a-24", scheduledAt: "2026-06-15T14:00:00.000Z", agreedPrice: 95, managedPostDraft: null },
      { channelId: "channel-2", productId: "b-24", scheduledAt: "2026-06-15T14:00:00.000Z", agreedPrice: 285 }],
  });
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
});

it("sends exactly what the classic window sends for the same answers", async () => {
  api.availability.mockResolvedValue({ slots: [] });
  schedule.occurrencesByChannels.mockResolvedValue({});
  const seed = { initialChannelId: "channel-1", initialScheduledAt: "2026-06-16T12:00:00.000Z" };
  const classic = renderSale(seed, "classic");
  fireEvent.change(screen.getByLabelText("Telegram username"), { target: { value: "@newclient" } });
  await waitFor(() => expect(button("Create sale")).toBeEnabled());
  await waitFor(() => expect(button("Sam")).toBeInTheDocument());
  fireEvent.click(button("Create sale"));
  await waitFor(() => expect(classic.props.onSubmit).toHaveBeenCalledOnce());
  classic.unmount();
  localStorage.clear();
  localStorage.setItem("selected-workspace-id", "workspace-1");

  const { props } = renderSale(seed);
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await waitFor(() => expect(button("Sam")).toBeInTheDocument());
  await next();
  // The channel came with the slot: its question is passed, but "Back" opens it.
  await question("When and for how long?");
  await next("Back");
  expect(await screen.findByRole("checkbox", { name: /City/ })).toBeChecked();
  await next();
  await timesKnown();
  // Its schedule has no places, so the time is typed.
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "12:00" } });
  await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
  await next();
  await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toEqual(vi.mocked(classic.props.onSubmit).mock.calls[0][0]);
});

it("records a leads deal without money and a sale in someone else's channel without publications", async () => {
  const user = userEvent.setup(), leads = renderSale({ initialChannelId: "channel-1" });
  await user.click(button("Leads"));
  await next();
  await question("When and for how long?");
  await timesKnown();
  await next();
  await question("How much per lead?");
  fireEvent.change(screen.getByRole("textbox", { name: "Price per lead" }), { target: { value: "5" } });
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("positive price and a whole number");
  fireEvent.change(screen.getByRole("textbox", { name: "Lead count" }), { target: { value: "20" } });
  await next();
  await question("Where is the post?");
  await next();
  await next("Record the sale");
  await waitFor(() => expect(leads.props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(leads.props.onSubmit).mock.calls[0][0]).toMatchObject({ dealKind: "LEADS", leadUnitPrice: 5, leadCount: 20, financeSkipped: true, advertiserName: "Direct sale" });
  leads.unmount();

  const external = renderSale();
  await user.click(button("Someone else’s channel"));
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "client@example.com" } });
  await next();
  fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
  await next();
  fireEvent.change(screen.getByRole("textbox", { name: "Amount received" }), { target: { value: "125,50" } });
  await next();
  await next("Record the sale");
  await waitFor(() => expect(external.props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(external.props.onSubmit).mock.calls[0][0]).toMatchObject({ externalChannelOwner: "@publisher", advertiserContact: "client@example.com", paymentAmount: 125.5, placements: [] });
});

it("finds an existing client by a typed @username instead of creating a duplicate", async () => {
  const onSearchAdvertisers = vi.fn().mockResolvedValue([buyer("regular", "Regular", "2026-06-01")]);
  renderSale({ onSearchAdvertisers });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@Regular" } });
  await waitFor(() => expect(screen.getByRole("textbox", { name: /Client/ })).toHaveValue("Regular"));
  expect(screen.getByText(/Bought before: 2 deals/)).toBeVisible();
});

it("sends only the post that is on the screen: a linked post replaces the written one", async () => {
  const user = userEvent.setup(), { props } = renderSale({ initialChannelId: "channel-1", initialScheduledAt: "2026-06-15T12:00:00.000Z" });
  await next(); await timesKnown(); await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
  await next();
  await user.click(screen.getByRole("radio", { name: /Paste a link/ }));
  fireEvent.change(screen.getByRole("textbox", { name: /Paste a link/ }), { target: { value: "https://t.me/city/5" } });
  await user.click(button("Attach the post"));
  expect(await screen.findByText("Attached: Old ad")).toBeVisible();
  // A wrong second link changes nothing, so the attached post stays on the screen next to the reason.
  vi.mocked(props.onLoadPublishedPosts).mockResolvedValue([]);
  fireEvent.change(screen.getByRole("textbox", { name: /Paste a link/ }), { target: { value: "https://t.me/city/404" } });
  await user.click(button("Attach the post"));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.getByText("Attached: Old ad")).toBeVisible();
  await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements).toEqual([expect.objectContaining({ telegramPostId: "post-1", managedPostDraft: null, scheduledAt: "2026-06-15T09:30:00.000Z" })]);
});

it("keeps the answers and the reason after a refused sale, and saves the draft on exit", async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn().mockRejectedValue(new Error("The slot is taken")), onSaveDraft = vi.fn().mockResolvedValue("draft-1");
  const { props } = renderSale({ initialChannelId: "channel-1", onSubmit, onSaveDraft });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next(); await timesKnown(); await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
  await next(); await next();
  await next("Record the sale");
  expect(await screen.findByRole("alert")).toHaveTextContent("The slot is taken");
  expect(button("Try again")).toBeEnabled();
  await user.click(button("Cancel"));
  await user.click(button("Save draft"));
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  expect(onSaveDraft).toHaveBeenCalledWith(expect.objectContaining({ advertiserContact: "@newclient" }), undefined);
});

it("continues a saved draft from the first open question and opens mutual promotion", async () => {
  const user = userEvent.setup();
  const first = renderSale({ onSaveDraft: vi.fn() });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await question("In which channels?");
  first.unmount();
  const { props } = renderSale();
  await user.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("In which channels?");
  await next("Back");
  await user.click(button("Mutual promo"));
  expect(push).toHaveBeenCalledWith("/ad-campaigns?section=mutual-promotion&create-new=mutual-promotion");
  expect(props.onClose).toHaveBeenCalled();
});

it("asks for the lead price again when a channel in another currency is chosen", async () => {
  const user = userEvent.setup();
  const mixed = { ...products, "channel-2": [{ ...product("b-24", "1/24", "300"), currency: "EUR" }] };
  api.listProductsByChannels.mockResolvedValue(mixed);
  const { props } = renderSale({ productsByChannelId: mixed as never, accounts: [{ id: "account-1", name: "Main", currency: "UAH", isActive: true }, { id: "account-2", name: "Cash", currency: "EUR", isActive: true }] as never });
  await user.click(button("Leads"));
  await next();
  await user.click(await screen.findByRole("checkbox", { name: /City/ }));
  await next(); await timesKnown(); await next();
  await question("How much per lead?");
  fireEvent.change(screen.getByRole("textbox", { name: "Price per lead" }), { target: { value: "50" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Lead count" }), { target: { value: "20" } });
  await next("Back"); await next("Back");
  await user.click(await screen.findByRole("checkbox", { name: /City/ }));
  await user.click(screen.getByRole("checkbox", { name: /News/ }));
  await next(); await timesKnown(); await next();
  await question("How much per lead?");
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("given in UAH, but the chosen channels sell in EUR");
  fireEvent.change(screen.getByRole("textbox", { name: "Price per lead" }), { target: { value: "1.2" } });
  await next();
  await question("Where is the post?");
  await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ paymentCurrency: "EUR", leadUnitPrice: 1.2, leadCount: 20 });
});

const slot = { initialChannelId: "channel-1", initialScheduledAt: "2026-06-15T12:00:00.000Z", initialTime: "12:00" };
const atPrice = async () => {
  await next(); await timesKnown(); await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
};

it("closes an untouched slot without a question", async () => {
  const { props } = renderSale(slot);
  await atPrice();
  fireEvent.click(button("Cancel"));
  expect(props.onClose).toHaveBeenCalledOnce();
});

it.each([
  ["the price", async () => { await atPrice(); fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "90" } }); }],
  ["the account", async () => { const user = userEvent.setup(); await atPrice(); await user.click(button("Account")); await user.click(await screen.findByRole("option", { name: /Cash/ })); }],
  ["the time", async () => { await next(); fireEvent.click(await screen.findByRole("button", { name: "18:00" })); }],
  ["the deal type", async () => { fireEvent.click(button("Leads")); }],
  ["whose channels are sold", async () => { fireEvent.click(screen.getByText(/^More/)); fireEvent.click(button("Someone else’s channel")); }],
  ["the source", async () => { const user = userEvent.setup(); fireEvent.click(screen.getByText(/^More/));
    await user.click(button("Origin")); await user.click((await screen.findAllByRole("option"))[1]); }],
])("asks before losing %s changed over a preselected slot", async (_name, change) => {
  const { props } = renderSale(slot);
  await change();
  fireEvent.click(button("Cancel"));
  expect(props.onClose).not.toHaveBeenCalled();
  expect(await screen.findByRole("button", { name: "Continue editing" })).toBeInTheDocument();
});

const savedPlacement = (channelId: string, productId: string, text?: string) => createPlacementDraft({ channelId, date: "2026-06-16", time: "14:00", autoTime: null, timezone: "UTC",
  product: Object.values(products).flat().find(item => item.id === productId) as never, managedPostDraft: text ? { title: text, text, imageUrls: [], buttonRows: [] } : null });
const savedSale = (payload: object) => [{ id: "draft-1", title: "Unfinished", createdAt: "2026-06-14T10:00:00Z", updatedAt: "2026-06-14T10:00:00Z", payload: {
  advertiserContact: "@newclient", advertiserTelegram: "@newclient", accountId: "account-1", channelSelectionMode: "channels", placementDates: ["2026-06-16"], placementDateRange: { from: "2026-06-16", to: "2026-06-16" }, ...payload } }] as never;
const openSaved = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /Saved drafts/ }));
  // The seller filled in by the window may already have made a local draft: the saved ones come last.
  fireEvent.click((await screen.findAllByRole("button", { name: /Continue draft/ })).at(-1)!);
  await question("When and for how long?");
};
const toPost = async () => {
  await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("400"));
  await next();
  await question("Where is the post?");
};

it("records both written posts after the sale was left on an unpicked published post and reopened", async () => {
  const first = renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1", "channel-2"], postMode: "individual", networkPricingMode: "total", networkTotalPrice: "400",
    placements: [savedPlacement("channel-1", "a-24", "First ad"), savedPlacement("channel-2", "b-24", "Second ad")] }) });
  await openSaved();
  await toPost();
  fireEvent.click(screen.getByRole("radio", { name: /Choose a published/ }));
  first.unmount();

  const { props } = renderSale();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("When and for how long?");
  await toPost();
  expect(screen.getByRole("radio", { name: /Choose a published/ })).toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => [item.channelId, item.managedPostDraft?.text])).toEqual([["channel-1", "First ad"], ["channel-2", "Second ad"]]);
});

it.each([["an older draft without a currency", undefined, "does not say in which currency"], ["a draft of the classic window", "UAH", "given in UAH, but the chosen channels sell in EUR"]])(
  "does not record the lead price of %s in another currency", async (_name, leadCurrency, message) => {
    const user = userEvent.setup();
    const mixed = { ...products, "channel-2": [{ ...product("b-24", "1/24", "300"), currency: "EUR" }] };
    api.listProductsByChannels.mockResolvedValue(mixed);
    const { props } = renderSale({ productsByChannelId: mixed as never, savedDrafts: savedSale({ leads: true, leadPrice: "50", leadCount: "20", leadCurrency,
      selectedChannelIds: ["channel-1"], postMode: "none", placements: [savedPlacement("channel-1", "a-24")] }),
      accounts: [{ id: "account-1", name: "Main", currency: "UAH", isActive: true }, { id: "account-2", name: "Cash", currency: "EUR", isActive: true }] as never });
    await openSaved();
    await next("Back");
    await user.click(await screen.findByRole("checkbox", { name: /City/ }));
    await user.click(screen.getByRole("checkbox", { name: /News/ }));
    await next(); await timesKnown();
    // Another channel instead of the first one: its day is full, so its time is asked again.
    fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "12:00" } });
    await next();
    await question("How much per lead?");
    await next();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("heading", { name: "How much per lead?" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Price per lead" }), { target: { value: "1.2" } });
    await next(); await next();
    await next("Record the sale");
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ paymentCurrency: "EUR", leadUnitPrice: 1.2, leadCount: 20 });
  });

it("leads the paid join requests from the leads tab to their own window", async () => {
  const { props } = renderSale();
  await screen.findByRole("region", { name: "Recent buyers" });
  expect(screen.queryByRole("button", { name: /^Leads paid/ })).toBeNull();
  fireEvent.click(screen.getByText("Leads", { selector: "button" }));
  fireEvent.click(button(/^Leads paid/));
  expect(props.onClose).toHaveBeenCalled();
  expect(push).toHaveBeenCalledWith("/ad-sales/sales?create-new=pay-leads");
});

it("records a new client typed by name alone, and says what a single Latin word is saved as", async () => {
  // The server refuses a name sent as a contact, so only the name goes.
  const { props } = renderSale({ initialChannelId: "channel-1", initialScheduledAt: "2026-06-15T12:00:00.000Z",
    networks: [{ id: "all", name: "All", systemKey: "ALL", channels: [{ id: "channel-1" }] }] as never });
  const field = screen.getByRole("textbox", { name: /Client/ });
  fireEvent.change(field, { target: { value: "newclient" } });
  expect(await screen.findByText(/added as @newclient/)).toBeVisible();
  fireEvent.change(field, { target: { value: "@ab" } });
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("check the @username");
  fireEvent.change(field, { target: { value: "Иван Петров 2" } });
  await next(); await timesKnown(); await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
  await next(); await next();
  await question("Review");
  // One channel is called by its own name, never by the system "All" network.
  expect(screen.getByText("City")).toBeVisible();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const sent = vi.mocked(props.onSubmit).mock.calls[0][0];
  expect(sent).toMatchObject({ createAdvertiser: true, advertiserName: "Иван Петров 2" });
  expect(sent.advertiserContact).toBeUndefined();
  expect(sent.advertiserTelegram).toBeUndefined();
});

it("does not leave the time question before the taken places are known", async () => {
  let answer!: (slots: object) => void;
  schedule.occurrencesByChannels.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  renderSale({ initialChannelId: "channel-1" });
  await next();
  await question("When and for how long?");
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("Checking which times are free");
  answer({ "channel-1": [{ slotId: "s", kind: "AD", state: "AVAILABLE", time: "14:00", timezone: "UTC", scheduledAt: "2026-06-15T14:00:00.000Z" }] });
  await waitFor(() => expect(button("14:00")).toHaveAttribute("aria-pressed", "true"));
  await next();
  await question("How much is it?");
});

const sold = (time: string) => ({ slotId: time, kind: "AD", state: "OCCUPIED", time, timezone: "UTC", scheduledAt: `2026-06-15T${time}:00.000Z` });
it.each([
  ["every place of the day is sold", () => schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("12:00")] }), "No free slots that day"],
  ["the taken places could not be read", () => schedule.occurrencesByChannels.mockRejectedValue(new Error("offline")), "Could not check the free times"],
])("asks for a time of one's own when %s", async (_name, answer, reason) => {
  answer();
  const { props } = renderSale({ initialChannelId: "channel-1" });
  await next();
  await question("When and for how long?");
  await timesKnown();
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent(reason);
  // The default 12:00 is not shown as an answer, so the same time can still be typed on purpose.
  expect(screen.getByLabelText("Own time")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "12:00" } });
  await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
  await next(); await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements[0].scheduledAt).toBe("2026-06-15T12:00:00.000Z");
});

it("does not record a day without free places that was chosen while editing the review and left by Back", async () => {
  const { props } = renderSale({ initialChannelId: "channel-1" });
  await atPrice();
  await next(); await next();
  await question("Review");
  fireEvent.click(button("Edit When and for how long?"));
  await question("When and for how long?");
  // Tomorrow has no places at all.
  fireEvent.click(button(/16/));
  await timesKnown();
  await next("Back");
  await question("Review");
  await next("Record the sale");
  await question("When and for how long?");
  expect(screen.getByRole("alert")).toHaveTextContent("is not chosen yet");
  expect(screen.getByRole("region", { name: "Time, UTC" })).toHaveTextContent("no common free slot");
  expect(props.onSubmit).not.toHaveBeenCalled();
});

it("needs a time for every day that has no free place, not only for one of them", async () => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("12:00")] });
  const { props } = renderSale({ initialChannelId: "channel-1" });
  await next();
  await question("When and for how long?");
  fireEvent.click(button(/16/));
  await timesKnown();
  fireEvent.click(screen.getByText("Different by day"));
  fireEvent.click(screen.getByRole("switch", { name: "Own time for each day" }));
  fireEvent.change(screen.getByLabelText("Own time: 2026-06-15"), { target: { value: "09:30" } });
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("no common free slot");
  expect(screen.getByLabelText("Own time: 2026-06-15")).toHaveValue("09:30");
  expect(screen.getByLabelText("Own time: 2026-06-16")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Own time: 2026-06-16"), { target: { value: "12:00" } });
  await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("200"));
  await next(); await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => item.scheduledAt)).toEqual(["2026-06-15T09:30:00.000Z", "2026-06-16T12:00:00.000Z"]);
});

it("still has no time in a draft that was left before one was chosen", async () => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("12:00")] });
  const first = renderSale({ initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  first.unmount();
  renderSale();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("When and for how long?");
  await timesKnown();
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("No free slots that day");
  expect(screen.getByLabelText("Own time")).toHaveValue("");
});

/** Rewrites the saved draft the way the window kept it before it remembered who chose the time. */
const makeOlder = (times: string[], more: Partial<SalePlacementDraft> = {}) => {
  const key = Object.keys(localStorage).find(name => localStorage.getItem(name)?.includes('"placements"'))!;
  const saved = JSON.parse(localStorage.getItem(key)!);
  for (const draft of saved.drafts) draft.form.placements.forEach((placement: Partial<SalePlacementDraft>, i: number) => {
    delete placement.autoTime;
    Object.assign(placement, more, { time: times[i] });
  });
  localStorage.setItem(key, JSON.stringify(saved));
};
const reopenDraft = async () => {
  const view = renderSale();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("When and for how long?");
  await timesKnown();
  return view;
};

const free = (time: string) => ({ ...sold(time), state: "AVAILABLE" });
const storedDrafts = () => JSON.stringify(Object.entries(localStorage).filter(([, value]) => value.includes('"placements"')));
const storedPlacements = () => JSON.parse(Object.values(localStorage).find(value => value.includes('"placements"'))!).drafts[0].form.placements as SalePlacementDraft[];
/** A draft with a client and channel-1, one day for each time, saved by the older window. */
const leaveOlderDraft = async (...times: string[]) => {
  const first = renderSale({ initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  if (times.length > 1) {
    await next();
    await question("When and for how long?");
    fireEvent.click(button(/16/));
    await waitFor(() => expect(storedPlacements()).toHaveLength(2));
  }
  first.unmount();
  makeOlder(times);
};

it.each([
  ["the default 12:00, taken by now", "12:00", "Already taken: City, Today"],
  ["another time, taken by now", "15:45", "Already taken: City, Today"],
  ["another time, already gone", "09:10", "Already passed: City, Today"],
  ["another time, still free", "18:00", null],
])("asks once to confirm the time of an older draft: %s", async (_name, time, taken) => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("12:00"), sold("15:45"), free("18:00"), free("21:00")] });
  await leaveOlderDraft(time);
  const first = await reopenDraft();
  const region = screen.getByRole("region", { name: "Time, UTC" });
  expect(region).toHaveTextContent(`The draft had ${time}`);
  if (taken) expect(region).toHaveTextContent(taken); else expect(region).not.toHaveTextContent("Already");
  for (const slot of ["18:00", "21:00"]) expect(button(slot)).toHaveAttribute("aria-pressed", "false");
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("Confirm the time from the draft");
  fireEvent.click(button(`Keep ${time}`));
  expect(region).not.toHaveTextContent("The draft had");
  await next();
  await question("How much is it?");
  first.unmount();
  await reopenDraft();
  expect(screen.queryByRole("button", { name: `Keep ${time}` })).toBeNull();
  await next();
  await question("How much is it?");
});

it("still asks after the first opening has filled in the prices and saved the older draft by itself", async () => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [free("18:00")] });
  await leaveOlderDraft("15:45");
  makeOlder(["15:45"], { expectedViews: null, recommendedPrice: "", agreedPrice: "" });
  const older = storedDrafts();
  const first = await reopenDraft();
  await waitFor(() => expect(storedDrafts()).not.toBe(older));
  await waitFor(() => expect(storedPlacements()).toEqual([expect.objectContaining({ time: "15:45", expectedViews: 100, agreedPrice: "100" })]));
  expect(storedPlacements()[0]).not.toHaveProperty("autoTime");
  await waitFor(() => expect(button("Keep 15:45")).toBeEnabled());
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("Confirm the time from the draft");
  first.unmount();
  // With the prices in place, another opening has nothing to save.
  const filled = storedDrafts();
  vi.setSystemTime(new Date("2026-06-15T10:05:00.000Z"));
  await reopenDraft();
  await waitFor(() => expect(button("Keep 15:45")).toBeEnabled());
  expect(storedDrafts()).toBe(filled);
});

it("keeps the different times of the days of an older draft with one tap", async () => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("15:45"), free("21:00")] });
  await leaveOlderDraft("15:45", "18:00");
  await reopenDraft();
  await waitFor(() => expect(button("Keep 15:45, 18:00")).toBeEnabled());
  expect(screen.getAllByRole("button", { name: /^Keep/ })).toHaveLength(1);
  expect(screen.getByRole("region", { name: "Time, UTC" })).toHaveTextContent(/Already taken: City, Today 15:45\./);
  expect(screen.getByRole("region", { name: /^Time, UTC · .*16/ })).toHaveTextContent("The draft had 18:00");
  fireEvent.click(button("Keep 15:45, 18:00"));
  expect(screen.queryByText(/The draft had/)).toBeNull();
  await next();
  await question("How much is it?");
  expect(storedPlacements().map(({ time, autoTime }) => [time, autoTime])).toEqual([["15:45", null], ["18:00", null]]);
});

it("keeps the other days with one tap after one of them got another time", async () => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [free("21:00")] });
  await leaveOlderDraft("15:45", "18:00");
  await reopenDraft();
  const today = within(await screen.findByRole("region", { name: "Time, UTC · Today" }));
  fireEvent.click(await today.findByRole("button", { name: "21:00" }));
  fireEvent.click(button("Keep 18:00"));
  await next();
  await question("How much is it?");
  expect(storedPlacements().map(({ time }) => time)).toEqual(["21:00", "18:00"]);
});

const inClassic = async (edit: () => void | Promise<void>) => {
  const classic = renderSale({}, "classic");
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await edit();
  classic.unmount();
};
const type = (input: HTMLElement, value: string) => { fireEvent.change(input, { target: { value } }); };

it.each<[string, string[], () => Promise<void>]>([
  ["for the whole sale", ["12:00"], async () => type(await screen.findByLabelText("Time"), "15:45")],
  ["for each day", ["12:00", "13:00"], async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Set by date" }));
    for (const day of ["2026-06-15", "2026-06-16"]) type(screen.getByLabelText(`Time ${day}`), "15:45");
  }],
  ["for one placement", ["12:00"], async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Show placements" }));
    fireEvent.click(screen.getByRole("button", { name: "Actions for City" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit channel settings" }));
    type(screen.getAllByLabelText("Time").at(-1)!, "15:45");
  }],
])("does not ask again about a time typed in the classic window %s", async (_name, times, edit) => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [free("18:00")] });
  await leaveOlderDraft(...times);
  await inClassic(edit);
  expect(storedPlacements().map(({ time }) => time)).toEqual(times.map(() => "15:45"));
  await reopenDraft();
  expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull();
  await next();
  await question("How much is it?");
});

it("never replaces a time that the classic window changed and put back", async () => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [free("18:00")] });
  const first = renderSale({ initialChannelId: "channel-1" });
  type(screen.getByRole("textbox", { name: /Client/ }), "@newclient");
  await next();
  await waitFor(() => expect(button("18:00")).toHaveAttribute("aria-pressed", "true"));
  first.unmount();
  await inClassic(async () => { for (const time of ["15:45", "18:00"]) type(await screen.findByLabelText("Time"), time); });
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("18:00"), free("21:00")] });
  await reopenDraft();
  await screen.findByRole("button", { name: "21:00" });
  expect(screen.getByLabelText("Own time")).toHaveValue("18:00");
});

it("keeps 12:00 typed by hand after the draft is opened again", async () => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("12:00")] });
  const first = renderSale({ initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await question("When and for how long?");
  await timesKnown();
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "12:00" } });
  first.unmount();
  const { props } = await reopenDraft();
  expect(screen.getByLabelText("Own time")).toHaveValue("12:00");
  await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
  await next(); await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const [sent] = vi.mocked(props.onSubmit).mock.calls[0][0].placements;
  expect(sent.scheduledAt).toBe("2026-06-15T12:00:00.000Z");
  expect(sent).not.toHaveProperty("autoTime");
});

it("checks the suggested time again for a channel added from the review", async () => {
  const user = userEvent.setup(), { props } = renderSale({ initialChannelId: "channel-1" });
  await atPrice();
  await next(); await next();
  await question("Review");
  expect(screen.getByText(/Today 18:00/)).toBeVisible();
  fireEvent.click(button("Edit In which channels?"));
  await question("In which channels?");
  await user.click(await screen.findByRole("checkbox", { name: /News/ }));
  await next("Done");
  await question("Review");
  await waitFor(() => expect(button("Record the sale")).toBeEnabled());
  await next("Record the sale");
  // 18:00 is sold in the second channel.
  await question("When and for how long?");
  await waitFor(() => expect(button("14:00")).toHaveAttribute("aria-pressed", "true"));
  expect(props.onSubmit).not.toHaveBeenCalled();
});

it("suggests a time for a day that came from the calendar without one", async () => {
  renderSale({ initialScheduledAt: "2026-06-15T12:00:00.000Z" });
  await next();
  await userEvent.setup().click(await screen.findByRole("button", { name: /^Local/ }));
  await next("Next: 2 channels");
  await question("When and for how long?");
  await waitFor(() => expect(button("14:00")).toHaveAttribute("aria-pressed", "true"));
});

it("saves the time in the zone on the screen after the workspace changed its zone", async () => {
  const placements = [savedPlacement("channel-1", "a-24"), savedPlacement("channel-2", "b-24")].map(item => ({ ...item, timezone: "Europe/Kyiv" }));
  const { props } = renderSale({ workspaceTimezone: "Europe/Warsaw",
    savedDrafts: savedSale({ selectedChannelIds: ["channel-1", "channel-2"], postMode: "shared", networkPricingMode: "total", networkTotalPrice: "400", placements }) });
  await openSaved();
  expect(screen.getByRole("region", { name: "Time, Warsaw" })).toBeVisible();
  fireEvent.change(await screen.findByLabelText("Own time"), { target: { value: "18:00" } });
  await toPost();
  await next();
  await question("Review");
  expect(screen.getByText(/18:00 · /)).toBeVisible();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  // 18:00 in Warsaw, not 18:00 in Kyiv.
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => [item.scheduledAt, item.timezone])).toEqual([
    ["2026-06-16T16:00:00.000Z", "Europe/Warsaw"], ["2026-06-16T16:00:00.000Z", "Europe/Warsaw"]]);
});
