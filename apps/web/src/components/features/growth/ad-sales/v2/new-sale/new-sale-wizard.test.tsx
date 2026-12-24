import "@/components/ui/v2/dialog-test";
import type { ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { markAdSaleCheckoutUncertain } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { ApiStreamError } from "@/lib/http/api-progress";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { AdSaleModal } from "../../ad-sale-modal";
import { createPlacementDraft } from "../../ad-sale-placement-draft";

// The whole window is walked through: on a loaded machine a step may take longer than the default second.
configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 20_000 });

const api = vi.hoisted(() => ({ listAdvertisers: vi.fn(), listProductsByChannels: vi.fn(), availability: vi.fn(), findCheckoutAttempt: vi.fn() }));
const schedule = vi.hoisted(() => ({ occurrencesByChannels: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "workspace-1", role: "owner" } }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: api, telegramPublicationSchedulesApi: schedule,
  workspaceMembersApi: { select: async () => [{ id: "member-1", isCurrentUser: true, user: { name: "Sam" } }] },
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
  return { ...view, props, client };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** The window ignores a second tap for 350 ms after a new question. */
async function next(name: string | RegExp = /^Next/) {
  vi.advanceTimersByTime(400);
  fireEvent.click(button(name));
  vi.advanceTimersByTime(400);
}
async function sellExternal(user: ReturnType<typeof userEvent.setup>) {
  await user.click(button("What was sold"));
  await user.click(await screen.findByRole("option", { name: "Someone else’s channel" }));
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
  expect(within(recent).getAllByRole("radio").map(row => row.textContent)).toEqual([expect.stringContaining("Latest"), expect.stringContaining("Older"), expect.stringContaining("Newbie")]);
  await user.click(within(recent).getByRole("radio", { name: /Latest/ }));
  // The choice stays on the first question, with the rest of it already filled in.
  expect(screen.getByRole("heading", { name: "Who bought it?" })).toBeVisible();
  await waitFor(() => expect(button("Sold by")).toHaveTextContent("Sam"));
  expect(button("Origin")).toHaveTextContent("Repeat");
  expect(button("What was sold")).toHaveTextContent("My channels");
  // The number of past deals is in the list, not said twice.
  expect(screen.queryByText(/Bought before/)).toBeNull();
  await next();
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
  await waitFor(() => expect(button("Sold by")).toHaveTextContent("Sam"));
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
  // The message belongs to the field it speaks about, not only to the bottom of the window.
  expect(screen.getByRole("textbox", { name: "Lead count" })).toHaveAccessibleDescription(/positive price and a whole number/);
  expect(screen.getByRole("textbox", { name: "Lead count" })).toBeInvalid();
  expect(screen.getByRole("textbox", { name: "Price per lead" })).toBeValid();
  fireEvent.change(screen.getByRole("textbox", { name: "Lead count" }), { target: { value: "20" } });
  await next();
  await question("Where is the post?");
  await next();
  await next("Record the sale");
  await waitFor(() => expect(leads.props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(leads.props.onSubmit).mock.calls[0][0]).toMatchObject({ dealKind: "LEADS", leadUnitPrice: 5, leadCount: 20, financeSkipped: true, advertiserName: "Direct sale" });
  leads.unmount();

  const external = renderSale();
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "client@example.com" } });
  await sellExternal(user);
  await next();
  fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
  await next();
  fireEvent.change(screen.getByRole("textbox", { name: "Amount received" }), { target: { value: "125,50" } });
  await next();
  await next("Record the sale");
  await waitFor(() => expect(external.props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(external.props.onSubmit).mock.calls[0][0]).toMatchObject({ externalChannelOwner: "@publisher", advertiserContact: "client@example.com", paymentAmount: 125.5, placements: [] });
});

it.each(["@Regular", "Regular", "REGULAR"])("finds an existing client by the typed username %s instead of creating a duplicate", async typed => {
  const onSearchAdvertisers = vi.fn().mockResolvedValue([buyer("regular", "Regular", "2026-06-01")]);
  renderSale({ onSearchAdvertisers });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: typed } });
  await waitFor(() => expect(screen.getByRole("textbox", { name: /Client/ })).toHaveValue("Regular"));
  expect(await screen.findByRole("radio", { name: /Regular/ })).toBeChecked();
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
  const onSubmit = vi.fn().mockRejectedValue(new ApiStreamError("The slot is taken", { status: 409 })), onSaveDraft = vi.fn().mockResolvedValue("draft-1");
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

it("continues a saved draft from the first open question", async () => {
  const user = userEvent.setup();
  const first = renderSale({ onSaveDraft: vi.fn() });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await question("In which channels?");
  first.unmount();
  renderSale();
  await user.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("In which channels?");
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
  ["whose channels are sold", async () => { await sellExternal(userEvent.setup()); }],
  ["the source", async () => { const user = userEvent.setup();
    await user.click(button("Origin")); await user.click((await screen.findAllByRole("option"))[1]); }],
])("asks before losing %s changed over a preselected slot", async (_name, change) => {
  const { props } = renderSale({ ...slot, initialAdvertiser: buyer("regular", "Regular", "2026-06-01") as never });
  await change();
  fireEvent.click(button("Cancel"));
  expect(props.onClose).not.toHaveBeenCalled();
  expect(await screen.findByRole("button", { name: "Continue editing" })).toBeInTheDocument();
});

const savedPlacement = (channelId: string, productId: string, text?: string) => createPlacementDraft({ channelId, date: "2026-06-16", time: "14:00", timezone: "UTC",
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

it("asks only for this sale: no mutual promotion and no paid join requests, which live in «Add»", async () => {
  renderSale();
  await screen.findByRole("region", { name: "Recent buyers" });
  expect(screen.queryByRole("button", { name: "Mutual promo" })).toBeNull();
  fireEvent.click(screen.getByText("Leads", { selector: "button" }));
  expect(screen.queryByRole("button", { name: /^Leads paid/ })).toBeNull();
  expect(button("Sold by")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Origin" })).toBeNull();
});

it("records a new client typed by name alone, and says what a single Latin word is saved as", async () => {
  // The server refuses a name sent as a contact, so only the name goes.
  const { props } = renderSale({ initialChannelId: "channel-1", initialScheduledAt: "2026-06-15T12:00:00.000Z",
    networks: [{ id: "all", name: "All", systemKey: "ALL", channels: [{ id: "channel-1" }] }] as never });
  const field = screen.getByRole("textbox", { name: /Client/ });
  fireEvent.change(field, { target: { value: "newclient" } });
  expect(await screen.findByText(/added as @newclient/)).toBeVisible();
  fireEvent.change(field, { target: { value: "ivan" } });
  expect(await screen.findByText(/named “ivan” is added/)).toBeVisible();
  fireEvent.change(field, { target: { value: "@ab" } });
  // Nothing is promised for a username the server refuses.
  expect(screen.queryByText(/is added/)).toBeNull();
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("5–32 Latin letters");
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

it("counts the origin again for another client, but never over a choice made for this one", async () => {
  const user = userEvent.setup();
  let answer: (clients: unknown[]) => void = () => {};
  renderSale({ onSearchAdvertisers: vi.fn(() => new Promise(resolve => { answer = resolve as never; })) as never });
  const origin = () => screen.getByRole("button", { name: "Origin" });
  const recent = within(await screen.findByRole("region", { name: "Recent buyers" }));
  await user.click(recent.getByRole("radio", { name: /Newbie/ }));
  expect(origin()).toHaveTextContent("New");
  await user.click(recent.getByRole("radio", { name: /Latest/ }));
  expect(origin()).toHaveTextContent("Repeat");
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "regular" } });
  expect(origin()).toHaveTextContent("New");
  // The base answers after the origin was chosen by hand: the client is found, the choice stays.
  await user.click(origin());
  await user.click(await screen.findByRole("option", { name: /telega/ }));
  await waitFor(() => { answer([buyer("regular", "Regular", "2026-06-01")]); expect(screen.getByRole("textbox", { name: /Client/ })).toHaveValue("Regular"); });
  expect(origin()).toHaveTextContent("telega.io");
});

it("keeps a sale without a seller when nobody was chosen by hand", async () => {
  const user = userEvent.setup();
  renderSale({ initialAdvertiser: buyer("regular", "Regular", "2026-06-01") as never });
  const seller = await screen.findByRole("button", { name: "Sold by" });
  await waitFor(() => expect(seller).toHaveTextContent("Sam"));
  await user.click(seller);
  await user.click(await screen.findByRole("option", { name: "Not assigned" }));
  expect(seller).toHaveTextContent("Not assigned");
  expect(button("Origin")).toHaveTextContent("Repeat");
});

it("shows the saved icon of a network next to its name", async () => {
  renderSale({ networks: [{ id: "network-1", name: "Local", iconPresentation: { type: "unicode", value: "🌴" }, channels: [{ id: "channel-1" }, { id: "channel-2" }] }] as never });
  await next();
  expect(await screen.findByRole("button", { name: /Local/ })).toHaveTextContent("🌴");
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
  ["every place of the day is sold", () => schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("12:00")] }), "No free slots in the next 14 days"],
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

it.each([["after", true], ["before", false]])("does not record a day without free places that was chosen while editing the review and left by Back %s the answer about free times", async (_name, wait) => {
  const { props } = renderSale({ initialChannelId: "channel-1" });
  await atPrice();
  await next(); await next();
  await question("Review");
  fireEvent.click(button("Edit When and for how long?"));
  await question("When and for how long?");
  // Tomorrow has no places at all.
  fireEvent.click(button(/16/));
  if (wait) await timesKnown();
  await next("Back");
  await question("Review");
  await next("Record the sale");
  await question("When and for how long?");
  // The reason follows what is known by now.
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("no common free slot"));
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
  expect(screen.getByRole("alert")).toHaveTextContent("No free slots in the next 14 days");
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
  expect(screen.getByRole("alert")).toHaveTextContent("No free slots in the next 14 days");
  expect(screen.getByLabelText("Own time")).toHaveValue("");
});

it("chooses the time again for a channel added from the review, and shows it before the sale is recorded", async () => {
  // City is free at 14:00, News only at 18:00.
  schedule.occurrencesByChannels.mockImplementation(async (ids: string[]) => Object.fromEntries(ids.map(id =>
    [id, [ad("2026-06-15T14:00", id === "channel-1" ? "AVAILABLE" : "OCCUPIED"), ad("2026-06-15T18:00")]])));
  const user = userEvent.setup(), { props } = renderSale({ initialChannelId: "channel-1" });
  await atPrice();
  await next(); await next();
  await question("Review");
  expect(screen.getByText(/Today 14:00/)).toBeVisible();
  fireEvent.click(button("Edit In which channels?"));
  await question("In which channels?");
  await user.click(await screen.findByRole("checkbox", { name: /News/ }));
  await next("Done");
  await question("Review");
  expect(await screen.findByText(/Today 18:00/)).toBeVisible();
  await waitFor(() => expect(button("Record the sale")).toBeEnabled());
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => item.scheduledAt)).toEqual(["2026-06-15T18:00:00.000Z", "2026-06-15T18:00:00.000Z"]);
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

it("keeps a sale left without a seller through both kinds of drafts", async () => {
  const user = userEvent.setup(), onSaveDraft = vi.fn().mockResolvedValue("draft-1");
  const seller = () => screen.getByRole("button", { name: "Sold by" });
  const first = renderSale({ ...slot, onSaveDraft });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await waitFor(() => expect(seller()).toHaveTextContent("Sam"));
  await user.click(seller());
  await user.click(await screen.findByRole("option", { name: "Not assigned" }));
  await user.click(button("Cancel"));
  await user.click(button("Save draft"));
  await waitFor(() => expect(onSaveDraft).toHaveBeenCalled());
  const payload = onSaveDraft.mock.calls[0][0];
  first.unmount();

  // The draft kept in the workspace.
  localStorage.removeItem("telegram-ad-sales:draft:workspace-1");
  const saved = renderSale({ savedDrafts: savedSale(payload) });
  await waitFor(() => expect(saved.client.isFetching()).toBe(0));
  await openSaved();
  await next("Back"); await next("Back");
  expect(seller()).toHaveTextContent("Not assigned");
  saved.unmount();

  // The draft kept in the browser goes all the way to the request.
  const { props } = renderSale();
  await user.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("When and for how long?");
  await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
  await next(); await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].assignedMemberId).toBeNull();
});

it("starts a new sale with the current user after nobody was chosen in the previous one", async () => {
  const user = userEvent.setup();
  renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], placements: [savedPlacement("channel-1", "a-24")] }) });
  const seller = () => screen.getByRole("button", { name: "Sold by" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await waitFor(() => expect(seller()).toHaveTextContent("Sam"));
  await user.click(seller());
  await user.click(await screen.findByRole("option", { name: "Not assigned" }));
  fireEvent.click(button(/Saved drafts/));
  fireEvent.click(await screen.findByRole("button", { name: "Create new" }));
  fireEvent.change(await screen.findByRole("textbox", { name: /Client/ }), { target: { value: "@another" } });
  expect(seller()).toHaveTextContent("Sam");
});

const typeRegular = async () => {
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "regular" } });
  await atPrice();
  await next(); await next();
  await question("Review");
};

it("sends a repeat client typed faster than the search answers as that client", async () => {
  let answer!: (clients: unknown[]) => void;
  const { props } = renderSale({ ...slot, onSearchAdvertisers: vi.fn(() => new Promise(resolve => { answer = resolve as never; })) as never });
  await typeRegular();
  await next("Record the sale");
  await waitFor(() => expect(props.onSearchAdvertisers).toHaveBeenCalled());
  expect(props.onSubmit).not.toHaveBeenCalled();
  answer([buyer("regular", "Regular", "2026-06-01")]);
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ advertiserId: "regular", createAdvertiser: false, origin: "REPEAT" });
});

it("sends the sale when the search fails, and a late answer does not change the form being sent", async () => {
  let refuse!: (reason: Error) => void;
  const onSearchAdvertisers = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([buyer("regular", "Regular", "2026-06-01")]);
  const { props, client } = renderSale({ ...slot, onSearchAdvertisers, onSubmit: vi.fn(() => new Promise((_, reject) => { refuse = reject; })) as never });
  await typeRegular();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ advertiserId: null, createAdvertiser: true, advertiserTelegram: "@regular" });
  // The answer reaches the window in a later task, so give it one.
  await act(async () => { await client.refetchQueries({ queryKey: ["telegram-ad-sales", "new-sale-clients"] }); await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(onSearchAdvertisers).toHaveBeenCalledTimes(2);
  expect(screen.getByText("regular")).toBeVisible();
  expect(screen.queryByText(/Regular/)).toBeNull();
  // Refused: the form is the user's again, and the next try goes to the client that was found.
  refuse(new Error("The slot is taken"));
  expect(await screen.findByText(/Regular/)).toBeVisible();
});

it("sends the sale as it is when the search never answers", async () => {
  const { props } = renderSale({ ...slot, onSearchAdvertisers: vi.fn(() => new Promise<never>(() => {})) });
  await typeRegular();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce(), { timeout: 4_000 });
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ advertiserId: null, createAdvertiser: true, advertiserTelegram: "@regular" });
}, 10_000);

const ad = (scheduledAt: string, state = "AVAILABLE") => ({ slotId: scheduledAt, kind: "AD", state, time: scheduledAt.slice(11, 16), timezone: "UTC", scheduledAt: `${scheduledAt}:00.000Z` });
const chosen = () => screen.getAllByRole("button", { pressed: true }).map(item => item.textContent);

it("chooses the nearest day and time free in all channels, and again for other channels", async () => {
  // Together they are free only on the 17th; City alone is free today, but its 09:00 has already passed and 11:00 is sold without a post yet.
  const city = [ad("2026-06-15T09:00"), { ...ad("2026-06-15T11:00"), adSold: true }, ad("2026-06-15T18:10"), ad("2026-06-17T20:00"), ad("2026-06-17T21:00")];
  const news = [ad("2026-06-15T18:10", "OCCUPIED"), ad("2026-06-16T18:10"), ad("2026-06-17T20:00"), ad("2026-06-17T21:00")];
  schedule.occurrencesByChannels.mockImplementation(async (ids: string[]) => Object.fromEntries(ids.map(id => [id, id === "channel-1" ? city : news])));
  const { props } = renderSale();
  await next();
  fireEvent.click(await screen.findByRole("button", { name: /^Local/ }));
  await next("Next: 2 channels");
  await question("When and for how long?");
  await waitFor(() => expect(chosen()).toEqual([expect.stringMatching(/17/), "20:00", "1/24"]));
  await next("Back");
  fireEvent.click(await screen.findByRole("checkbox", { name: /News/ }));
  await next("Next: 1 channel");
  await waitFor(() => expect(chosen()).toEqual(["Today", "18:10", "1/24"]));
  // A time of one's own stays, whatever is free in the other channels.
  fireEvent.click(button("Own time"));
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "19:05" } });
  await next("Back");
  fireEvent.click(await screen.findByRole("checkbox", { name: /News/ }));
  await next("Next: 2 channels"); await timesKnown(); await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("400"));
  await next(); await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => item.scheduledAt)).toEqual(["2026-06-15T19:05:00.000Z", "2026-06-15T19:05:00.000Z"]);
});

it("chooses the day in the zone of the workspace, not in UTC", async () => {
  // 22:30 UTC is already the 16th in Kyiv.
  vi.setSystemTime(new Date("2026-06-15T22:30:00.000Z"));
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [ad("2026-06-15T21:00"), ad("2026-06-16T15:10")] });
  const { props } = renderSale({ initialChannelId: "channel-1", workspaceTimezone: "Europe/Kyiv" });
  await next();
  await question("When and for how long?");
  await waitFor(() => expect(chosen()).toEqual(["Today", "18:10", "1/24"]));
  await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
  await next(); await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements[0].scheduledAt).toBe("2026-06-16T15:10:00.000Z");
});

it("looks for a free time again in a draft that was left without one", async () => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("14:00")] });
  const first = renderSale({ initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await question("When and for how long?");
  await screen.findByText("No free slots in the next 14 days. Set your own time.");
  first.unmount();
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [ad("2026-06-16T18:10")] });
  renderSale();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("When and for how long?");
  await waitFor(() => expect(chosen()).toEqual([expect.stringMatching(/16/), "18:10", "1/24"]));
});

/** Two channels at 14:00 up to the question about the price, each priced by its format. */
async function toPrice(prices: Record<string, string>, overrides: Partial<Props> = {}) {
  const view = renderSale({ onRequestQuotePreview: vi.fn(async (requests: { requestId: string; telegramAdProductId?: string }[]) => ({ items: requests.map(request => ({ requestId: request.requestId,
    quote: { expectedViews: 100, targetCpm: "100", recommendedPrice: prices[request.telegramAdProductId ?? ""] ?? "0", minimumPrice: "0", warnings: [] } })) })) as never, ...overrides });
  await next();
  fireEvent.click(await screen.findByRole("button", { name: /^Local/ }));
  await next("Next: 2 channels"); await timesKnown(); await next();
  await question("How much is it?");
  return view;
}
const amount = () => screen.getByRole("textbox", { name: "Amount" });

it("fills in the price list total in whole hryvnias, shared to the cent, and follows the channels until it is typed", async () => {
  const { props } = await toPrice({ "a-24": "100.41", "b-24": "950.41" });
  await waitFor(() => expect(amount()).toHaveValue("1050"));
  expect(screen.queryByRole("button", { name: /price list/i })).toBeNull();
  await next("Back"); await next("Back");
  fireEvent.click(await screen.findByRole("checkbox", { name: /City/ }));
  await next("Next: 1 channel"); await timesKnown(); await next();
  await waitFor(() => expect(amount()).toHaveValue("950"));
  await next("Back"); await next("Back");
  fireEvent.click(await screen.findByRole("checkbox", { name: /City/ }));
  await next("Next: 2 channels"); await timesKnown(); await next();
  await waitFor(() => expect(amount()).toHaveValue("1050"));
  await next(); await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const sent = vi.mocked(props.onSubmit).mock.calls[0][0];
  expect(sent).toMatchObject({ paymentAmount: 1050, priceAllocation: { totalAmount: 1050 } });
  expect(sent.placements.reduce((sum, item) => sum + Math.round((item.agreedPrice ?? 0) * 100), 0)).toBe(105000);
});

it("keeps a typed total for other channels, and does not take an erased one for the old price", async () => {
  await toPrice({ "a-24": "100.41", "b-24": "950.41" });
  await waitFor(() => expect(amount()).toHaveValue("1050"));
  fireEvent.change(amount(), { target: { value: "900" } });
  await next("Back"); await next("Back");
  fireEvent.click(await screen.findByRole("checkbox", { name: /City/ }));
  await next("Next: 1 channel"); await timesKnown(); await next();
  await question("How much is it?");
  await waitFor(() => expect(amount()).toBeEnabled());
  expect(amount()).toHaveValue("900");
  fireEvent.change(amount(), { target: { value: "" } });
  await next();
  expect(screen.getByRole("alert")).toBeVisible();
  expect(amount()).toHaveValue("");
});

it("hides everything about money behind «Free»", async () => {
  const { props } = await toPrice({ "a-24": "100", "b-24": "300" });
  const free = screen.getByRole("switch", { name: "Free" });
  fireEvent.click(free);
  expect(screen.queryByRole("textbox", { name: "Amount" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Account" })).toBeNull();
  await next(); await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ financeSkipped: true, placements: [{ agreedPrice: 0 }, { agreedPrice: 0 }] });
});

it("lets a sale with a lost answer go again without a warning about a possible copy", async () => {
  api.findCheckoutAttempt.mockResolvedValue({ saleId: null });
  const onSubmit = vi.fn().mockImplementationOnce(async () => { markAdSaleCheckoutUncertain(); throw new Error("Failed to fetch"); }).mockResolvedValue({ sale: {} });
  const { props } = await toPrice({ "a-24": "100", "b-24": "300" }, { onSubmit });
  await waitFor(() => expect(amount()).toHaveValue("400"));
  await next(); await next(); await next("Record the sale");
  expect(await screen.findByRole("alert")).toHaveTextContent("the deal was not recorded");
  expect(screen.queryByText(/may have been created/)).toBeNull();
  await next("Try again");
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  expect(onSubmit).toHaveBeenCalledTimes(2);
});

it("does not take its own recorded deal for a slot sold to somebody else", async () => {
  // The answer is lost and the server is silent; the deal is there and its slot is no longer free.
  api.findCheckoutAttempt.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue({ saleId: "sale-1" });
  const onSubmit = vi.fn(async () => { markAdSaleCheckoutUncertain(); throw new Error("Failed to fetch"); });
  const { props, client } = await toPrice({ "a-24": "100", "b-24": "300" }, { onSubmit });
  await waitFor(() => expect(amount()).toHaveValue("400"));
  await next(); await next(); await next("Record the sale");
  await screen.findByRole("alert");
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [{ ...ad("2026-06-15T14:00"), adSold: true }], "channel-2": [{ ...ad("2026-06-15T14:00"), adSold: true }] });
  await act(async () => { await client.invalidateQueries(); await new Promise(resolve => setTimeout(resolve)); });
  expect(screen.getByText("Today 14:00 · 1/24")).toBeVisible();
  await next("Try again");
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  expect(onSubmit).toHaveBeenCalledOnce();
});

it("marks the refused field itself, and only until the answer is right", async () => {
  renderSale();
  const client = screen.getByRole("textbox", { name: /Client/ });
  fireEvent.change(client, { target: { value: "@ab" } });
  // Typing is not refused yet: the hint is enough.
  expect(client).toBeValid();
  await next();
  expect(client).toBeInvalid();
  expect(client).toHaveAttribute("aria-describedby", screen.getByRole("alert").id);
  fireEvent.change(client, { target: { value: "@publisher" } });
  expect(client).toBeValid();
  expect(client).not.toHaveAttribute("aria-describedby");
});

const today = (...times: string[]) => ({ "channel-1": times.map(time => ad(`2026-06-15T${time}`)) });
/** Answers every question over the suggested 14:00 up to the review. */
async function toReview() {
  await next();
  await waitFor(() => expect(chosen()).toEqual(["Today", "14:00", "1/24"]));
  await next();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("100"));
  await next(); await next();
  await question("Review");
}

it.each(["passed", "taken"])("does not go over the time question by the progress bar once the suggested slot is %s", async how => {
  schedule.occurrencesByChannels.mockResolvedValue(today("14:00"));
  const { client } = renderSale({ initialChannelId: "channel-1" });
  await toReview();
  fireEvent.click(button("Step 1"));
  vi.advanceTimersByTime(400);
  if (how === "passed") vi.setSystemTime(new Date("2026-06-15T14:00:01.000Z"));
  else {
    schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("14:00")] });
    await act(async () => { await client.invalidateQueries(); await new Promise(resolve => setTimeout(resolve)); });
  }
  fireEvent.click(button("Step 5"));
  await question("When and for how long?");
  expect(screen.getByRole("alert")).toHaveTextContent(/No free slots/);
});

it("suggests the next slot at the moment the suggested one passes", async () => {
  vi.setSystemTime(new Date("2026-06-15T13:59:58.500Z"));
  schedule.occurrencesByChannels.mockResolvedValue(today("14:00", "18:10"));
  renderSale({ initialChannelId: "channel-1" });
  await next();
  await waitFor(() => expect(chosen()).toEqual(["Today", "14:00", "1/24"]));
  vi.setSystemTime(new Date("2026-06-15T14:00:00.000Z"));
  await waitFor(() => expect(chosen()).toEqual(["Today", "18:10", "1/24"]), { timeout: 3000 });
});

it("does not record a suggested slot sold in the meantime, and offers the next one", async () => {
  schedule.occurrencesByChannels.mockResolvedValue(today("14:00", "18:10"));
  const { props } = renderSale({ initialChannelId: "channel-1" });
  await toReview();
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [{ ...ad("2026-06-15T14:00"), adSold: true }, ad("2026-06-15T18:10")] });
  await next("Record the sale");
  await question("When and for how long?");
  expect(screen.getByRole("alert")).toHaveTextContent("The suggested time has passed or was taken");
  expect(chosen()).toEqual(["Today", "18:10", "1/24"]);
  expect(props.onSubmit).not.toHaveBeenCalled();
  await next("Done");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements[0].scheduledAt).toBe("2026-06-15T18:10:00.000Z");
});

it.each([
  ["stays while it is free, also when an earlier one appears", ["12:00", "14:00"], "2026-06-15T10:00:00.000Z", "14:00"],
  ["is replaced when it was taken", ["18:10"], "2026-06-15T10:00:00.000Z", "18:10"],
  ["is replaced when it has passed", ["14:00", "18:10"], "2026-06-15T15:00:00.000Z", "18:10"],
])("a suggested time of a draft %s", async (_, free, now, time) => {
  schedule.occurrencesByChannels.mockResolvedValue(today("14:00"));
  const first = renderSale({ initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await toReview();
  first.unmount();
  vi.setSystemTime(new Date(now));
  schedule.occurrencesByChannels.mockResolvedValue(today(...free));
  renderSale();
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("When and for how long?");
  await waitFor(() => expect(chosen()).toEqual(["Today", time, "1/24"]));
});
