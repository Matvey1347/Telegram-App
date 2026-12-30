import "@/components/ui/v2/dialog-test";
import type { ComponentProps } from "react";
import type { TelegramAdvertiser } from "@telegram-system/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, configure, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAdSaleCheckoutAttempt, getAdSaleCheckoutAttempt, markAdSaleCheckoutUncertain } from "@/lib/features/growth/ad-sale-checkout-attempt";
import { saveAdSaleAttempt } from "@/lib/features/growth/ad-sale-sent-attempts";
import { ApiStreamError } from "@/lib/http/api-progress";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { createAppQueryClient } from "@/providers/query-provider";
import { NewDesignNavigation } from "@/components/navigation/new-design-context";
import { adFormatRequest } from "../../ad-format-choice";
import { renderWithI18n, TestI18nProvider } from "@/test/render-with-i18n";
import { AdSaleModal } from "../../ad-sale-modal";
import { createPlacementDraft } from "../../ad-sale-placement-draft";
import type { SalePlacementDraft } from "../../ad-sale-types";
import { useAdSaleCheckout } from "../../use-ad-sale-window";

// The whole window is walked through: on a loaded machine a step may take longer than the default second.
configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 20_000 });

const api = vi.hoisted(() => ({ listLeadRotation: vi.fn(), listAdvertisers: vi.fn(), listProductsByChannels: vi.fn(), availability: vi.fn(), findCheckoutAttempt: vi.fn(), checkoutSaleJob: vi.fn(), listAdvertiserLinks: vi.fn(async () => [] as object[]), listAdvertiserChannels: vi.fn(async (_id: string) => [] as object[]), getClientLeadPrice: vi.fn(async (_id: string) => ({ leadUnitPrice: null as string | null, leadCurrency: null as string | null })) }));
const schedule = vi.hoisted(() => ({ occurrencesByChannels: vi.fn() }));
const push = vi.hoisted(() => vi.fn());
const networkOptions = vi.hoisted(() => vi.fn(async () => [] as object[]));
const bot = vi.hoisted(() => ({ startPostImport: vi.fn(), readPostImport: vi.fn(), cancelPostImport: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales", useRouter: () => ({ push }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "workspace-1", role: "owner" } }) }));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({}) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", async original => ({
  ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: api, telegramPublicationSchedulesApi: schedule, telegramSystemBotApi: bot,
  telegramChannelNetworksApi: { listOptions: networkOptions },
  promosApi: { listPage: async () => ({ items: [{ id: "cr1", title: "Best one", text: "Join https://t.me/+client", imageUrls: [], buttonRows: [] }] }) },
  workspaceMembersApi: { select: async () => [{ id: "member-1", isCurrentUser: true, user: { name: "Sam" } }] },
}));


type Props = ComponentProps<typeof AdSaleModal>;
const buyer = (id: string, name: string, lastPurchaseAt: string | null) =>
  ({ id, displayName: name, telegramUsername: `@${id}`, totalSalesCount: lastPurchaseAt ? 2 : 0, lastPurchaseAt });
const product = (id: string, name: string, price: string) =>
  ({ id, name, currency: "UAH", defaultPricingMode: "CPM", defaultCpm: "100", minimumPrice: price, estimatedViews: 100, estimatedPrice: price });
const products = { "channel-1": [product("a-24", "1/24", "100"), product("a-48", "1/48", "150")], "channel-2": [product("b-24", "1/24", "300")] };

function renderSale(overrides: Partial<Props> = {}, design: "v2" | "classic" = "v2", newAddress = false, clientOverride?: QueryClient) {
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
  api.listLeadRotation.mockImplementation(async (query?: string) => (query ? await props.onSearchAdvertisers(query) : (await api.listAdvertisers()).items).map((client: TelegramAdvertiser) => ({
    id: client.id, displayName: client.displayName, telegramUsername: client.telegramUsername, photoUrl: client.photoUrl ?? null,
    totalSalesCount: client.totalSalesCount, leadConfiguration: { hasChannel: false, hasPrice: false }, channels: [],
  })));
  const client = clientOverride ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (more: Partial<Props> = {}) => <AppearanceProvider initialAppearance={{ design, theme: "light" }}><NewDesignNavigation active={newAddress}><QueryClientProvider client={client}><AdSaleModal {...props} {...more} /></QueryClientProvider></NewDesignNavigation></AppearanceProvider>;
  const view = renderWithI18n(tree());
  return { ...view, props, client, change: (more: Partial<Props>) => view.rerender(tree(more)) };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
/**
 * The window ignores a second tap for 350 ms after a new question. A button that waits for the price list is not
 * pressed: a person cannot press it either, and how long the answer takes must not decide the test.
 */
async function next(name: string | RegExp = /^Next/) {
  await waitFor(() => expect(button(name)).toBeEnabled());
  await quoted();
  vi.advanceTimersByTime(400);
  fireEvent.click(button(name));
  vi.advanceTimersByTime(400);
}
/** The price list has answered, with this total if one is given. Before that the field is closed and «Next» refuses, with the old amount still shown. */
const priced = (value?: string) => waitFor(() => {
  const amount = screen.getByRole("textbox", { name: "Amount" });
  expect(amount).toBeEnabled();
  if (value !== undefined) expect(amount).toHaveValue(value);
});
/** An earlier message may still be on the screen: the alert is read until it says this one. */
const alertSays = (text: string) => waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(text));
const quoted = () => waitFor(() => expect(screen.queryByText("Calculating the price list total…")).toBeNull());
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
  for (const call of Object.values(bot)) call.mockReset();
  localStorage.setItem("selected-workspace-id", "workspace-1");
  vi.useFakeTimers({ toFake: ["Date", "performance"] });
  vi.setSystemTime(new Date("2026-06-15T10:00:00.000Z"));
  api.listAdvertisers.mockResolvedValue({ items: [buyer("newbie", "Newbie", null), buyer("older", "Older", "2026-05-01"), buyer("latest", "Latest", "2026-06-10")] });
  api.listAdvertiserChannels.mockReset().mockResolvedValue([]);
  api.listAdvertiserLinks.mockReset().mockResolvedValue([]);
  networkOptions.mockReset().mockResolvedValue([]);
  api.listProductsByChannels.mockResolvedValue(products);
  api.findCheckoutAttempt.mockReset().mockResolvedValue({ recorded: false, saleId: null });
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
  const clientRow = screen.getByRole("textbox", { name: /Client/ }).closest(".grid");
  expect(clientRow).toContainElement(button("What was sold"));
  expect(clientRow).not.toContainElement(button("Sold by"));
  expect(clientRow).toHaveClass("grid-cols-2");
  const originRow = button("Origin").closest(".grid");
  expect(originRow).toHaveClass("grid-cols-2");
  expect(originRow).toContainElement(button("Sold by"));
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
  await priced("400");
  fireEvent.change(amount, { target: { value: "380" } });
  await user.click(button("Account"));
  await user.click(await screen.findByRole("option", { name: /Cash/ }));
  await next();
  await question("Where is the post?");
  expect(screen.getByRole("radio", { name: /From the bot/ })).toBeChecked();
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

it("sends what the classic window sends for the same answers, and only adds that the post comes later", async () => {
  api.availability.mockResolvedValue({ slots: [] });
  schedule.occurrencesByChannels.mockResolvedValue({});
  const seed = { initialChannelId: "channel-1", initialScheduledAt: "2026-06-16T12:00:00.000Z" };
  const classic = renderSale(seed, "classic");
  fireEvent.change(screen.getByLabelText("Telegram username"), { target: { value: "@newclient" } });
  await waitFor(() => expect(button("Create sale")).toBeEnabled());
  await waitFor(() => expect(button("Member: Sam")).toBeInTheDocument());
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
  await priced("100");
  await next();
  await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  // Besides, a first sending asks the server to refuse a key that already has a deal, and says what each placement has instead of a post.
  const old = vi.mocked(classic.props.onSubmit).mock.calls[0][0];
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toEqual({ ...old, rejectReplay: true, placements: old.placements.map(item => ({ ...item, postPlan: "LATER" })) });
});

it("sells one hour on top unless another time is chosen, at the price of the format", async () => {
  const user = userEvent.setup(), { props } = renderSale({ initialChannelId: "channel-1", initialScheduledAt: "2026-06-16T12:00:00.000Z" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await question("When and for how long?");
  await timesKnown();
  // The schedule has no places on this day, so the time is typed.
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "12:00" } });
  expect(button("1/24")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("On top: 1 h")).toBeVisible();
  await user.click(button("1/48"));
  await user.click(button("Edit"));
  await user.click(button("2 h"));
  expect(button("2/48")).toHaveAttribute("aria-pressed", "true");
  await next();
  await priced("150");
  await next();
  await next();
  await question("Review");
  expect(screen.getByText(/· 2\/48$/)).toBeVisible();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ paymentAmount: 150, placements: [{ channelId: "channel-1", productId: "a-48", topMinutes: 120 }] });
});

it("sends no format fields the API before this change does not know unless the top or a feed outside the price list is chosen", async () => {
  const user = userEvent.setup(), { props } = renderSale({ initialChannelId: "channel-1", initialScheduledAt: "2026-06-16T12:00:00.000Z" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await question("When and for how long?");
  await timesKnown();
  // The schedule has no places on this day, so the time is typed.
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "12:00" } });
  await user.click(button("1/48"));
  await next();
  await priced("150");
  await next();
  await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const [sold] = vi.mocked(props.onSubmit).mock.calls[0][0].placements;
  expect(adFormatRequest(sold.productId, sold.topMinutes)).toEqual({ telegramAdProductId: "a-48" });
});

it("sells a feed the channel has no format for", async () => {
  const user = userEvent.setup(), { props } = renderSale({ initialChannelId: "channel-2", initialScheduledAt: "2026-06-16T12:00:00.000Z" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await question("When and for how long?");
  await timesKnown();
  // The schedule has no places on this day, so the time is typed.
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "12:00" } });
  await user.click(button("1/72"));
  await next();
  // The price list has no such format: no price appears by itself, it is typed.
  expect(screen.getByRole("textbox", { name: "Amount" })).toBeEnabled();
  expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("");
  const asked = vi.mocked(props.onRequestQuotePreview).mock.calls.length;
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "70" } });
  await next();
  await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ paymentAmount: 70, placements: [{ channelId: "channel-2", productId: "feed:72", agreedPrice: 70 }] });
  expect(props.onRequestQuotePreview).toHaveBeenCalledTimes(asked);
});

it("does not split the price of the format chosen before between placements without a price", async () => {
  const user = userEvent.setup(), { props } = renderSale({ initialChannelId: "channel-2", initialScheduledAt: "2026-06-16T12:00:00.000Z" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await question("When and for how long?");
  await user.click(button("Thu 18"));
  await timesKnown();
  // The schedule has no places on this day, so the time is typed.
  fireEvent.change(screen.getByLabelText("Own time"), { target: { value: "12:00" } });
  await waitFor(() => expect(props.onRequestQuotePreview).toHaveBeenCalled());
  await user.click(button("1/72"));
  await next();
  expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("");
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "90" } });
  await next();
  await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ paymentAmount: 90, placements: [{ agreedPrice: 45 }, { agreedPrice: 45 }] });
});

it.each([
  ["the whole sum", { Amount: "300" }, 300, [150, 150]],
  ["the price of that placement", { "Amount: News, 2026-06-15": "70" }, 220, [150, 70]],
])("never prices a placement without a list price by itself next to one that has it: %s is typed", async (_case, typed, paymentAmount, prices) => {
  const user = userEvent.setup(), { props } = renderSale();
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await question("In which channels?");
  await user.click(button(/^Local/));
  await next("Next: 2 channels");
  await question("When and for how long?");
  await waitFor(() => expect(button("14:00")).toHaveAttribute("aria-pressed", "true"));
  // Both channels sell 1/24; only the first has 1/48 in its price list.
  await waitFor(() => expect(props.onRequestQuotePreview).toHaveBeenCalled());
  await user.click(button("1/48"));
  await next();
  await question("How much is it?");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toBeEnabled());
  expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("");
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("Enter an amount greater than zero.");
  await user.click(screen.getByText(/^Set up each placement/));
  expect(screen.getByRole("textbox", { name: "Amount: City, 2026-06-15" })).toHaveValue("150");
  expect(screen.getByRole("textbox", { name: "Amount: News, 2026-06-15" })).toHaveValue("0");
  for (const [name, value] of Object.entries(typed)) fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
  await next();
  await question("Where is the post?");
  await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const [payload] = vi.mocked(props.onSubmit).mock.calls[0];
  expect(payload).toMatchObject({ paymentAmount, placements: prices.map((agreedPrice) => ({ agreedPrice })) });
  // The server would split a total by list prices alone.
  expect(payload.priceAllocation).toBeUndefined();
});

it("prefills the chosen client's sole channel price in a new leads deal", async () => {
  api.listAdvertiserChannels.mockResolvedValue([{ id: "client-channel", leadUnitPrice: "12.5", leadCurrency: "UAH", links: [] }]);
  const user = userEvent.setup();
  const load = vi.fn(async () => ({ unitPrice: "50" }));
  renderSale({ initialChannelId: "channel-1", onLoadLeadPrice: load });
  const recent = await screen.findByRole("region", { name: "Recent buyers" });
  await user.click(within(recent).getByRole("radio", { name: /Latest/ }));
  await user.click(button("Leads"));
  await next(); await question("When and for how long?"); await timesKnown();
  await next(); await question("How much per lead?");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("12.5"));
  expect(load).not.toHaveBeenCalled();
});

it("keeps the previous-client-price prefill when none of the client's channels has a price", async () => {
  const load = vi.fn(async () => ({ unitPrice: "7.25" })), user = userEvent.setup();
  renderSale({ initialChannelId: "channel-1", onLoadLeadPrice: load });
  await user.click(within(await screen.findByRole("region", { name: "Recent buyers" })).getByRole("radio", { name: /Latest/ }));
  await user.click(button("Leads"));
  await next(); await question("When and for how long?"); await timesKnown();
  await next(); await question("How much per lead?");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("7.25"));
  expect(load).toHaveBeenCalledWith("latest", "UAH");
});

it("keeps link selection off the lead price step", async () => {
  api.listAdvertiserChannels.mockResolvedValue([
    { id: "a", leadUnitPrice: "10", leadCurrency: "UAH", links: [{ id: "link-a" }] },
    { id: "b", leadUnitPrice: "20", leadCurrency: "UAH", links: [{ id: "link-b" }] },
  ]);
  api.listAdvertiserLinks.mockResolvedValue([
    { id: "link-a", channelName: "Cooking", url: "t.me/a" }, { id: "link-b", channelName: "Travel", url: "t.me/b" },
  ]);
  const user = userEvent.setup();
  renderSale({ initialChannelId: "channel-1" });
  const recent = await screen.findByRole("region", { name: "Recent buyers" });
  await user.click(within(recent).getByRole("radio", { name: /Latest/ }));
  await user.click(button("Leads"));
  await next(); await question("When and for how long?"); await timesKnown();
  await next(); await question("How much per lead?");
  const price = screen.getByRole("textbox", { name: "Price per lead" });
  expect(price).toHaveValue("");
  expect(screen.queryByText("Client's link")).toBeNull();
  expect(screen.queryByText("No link")).toBeNull();
  expect(screen.queryByText("Add link")).toBeNull();
  expect(screen.queryByText("A separate link for each publication")).toBeNull();
});

it.each([["30", "b"], ["50", "new"]])("keeps the accepted lead price %s and applies the chosen link to the next post", async (price, id) => {
  api.getClientLeadPrice.mockResolvedValueOnce({ leadUnitPrice: id === "b" ? "30" : null, leadCurrency: "UAH" });
  api.listAdvertiserChannels.mockResolvedValue([
    { id: "a", leadUnitPrice: "50", leadCurrency: "UAH", links: [{ id: "a" }] },
    ...(id === "b" ? [{ id, leadUnitPrice: "80", leadCurrency: "UAH", links: [{ id }] }] : []),
  ]);
  api.listAdvertiserLinks.mockResolvedValue([{ id, channelName: "Destination", url: "t.me/+new" }]);
  const { props } = renderSale({ ...withBot, savedDrafts: savedSale({ leads: true, leadPrice: "", leadCount: "20", selectedAdvertiserId: "older", selectedChannelIds: ["channel-1"],
    postMode: "shared", placements: [savedPlacement("channel-1", "a-24", "Join https://t.me/+own")] }) });
  await openSaved();
  await next(); await question("How much per lead?");
  const field = () => screen.getByRole("textbox", { name: "Price per lead" });
  await waitFor(() => expect(field()).toHaveValue(price));
  await next(); await question("Where is the post?");
  fireEvent.click(await screen.findByText("Destination"));
  fireEvent.click(await screen.findByRole("radio", { name: /new/ }));
  await next("Back"); await question("How much per lead?");
  expect(field()).toHaveValue(price);
  await next(); await question("Where is the post?");
  fireEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  fireEvent.change(screen.getByPlaceholderText("Post text"), { target: { value: "Replacement t.me/+other" } });
  await next(); await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(props)[0]).toMatchObject({ advertiserLinkId: id, managedPostDraft: { text: "Replacement https://t.me/+new" } });
});

it("updates the automatic price on review when the client is changed there", async () => {
  api.listAdvertiserChannels.mockImplementation(async (id: string) => [{ id: `${id}-channel`, leadUnitPrice: id === "latest" ? "10" : "20", leadCurrency: "UAH", links: [] }]);
  const user = userEvent.setup();
  const { props } = renderSale({ initialChannelId: "channel-1" });
  const recent = await screen.findByRole("region", { name: "Recent buyers" });
  await user.click(within(recent).getByRole("radio", { name: /Latest/ }));
  await user.click(button("Leads"));
  await next(); await question("When and for how long?"); await timesKnown();
  await next(); await question("How much per lead?");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("10"));
  fireEvent.change(screen.getByRole("textbox", { name: "Lead count" }), { target: { value: "2" } });
  await next(); await question("Where is the post?");
  await user.click(screen.getByRole("radio", { name: /Add later/ }));
  await next(); await question("Review");
  await user.click(button("Edit Client"));
  vi.advanceTimersByTime(400);
  await user.click(await screen.findByRole("button", { name: /Older/ }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Client" })).toHaveValue("Older"));
  await next("Done"); await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(vi.mocked(props.onSubmit).mock.calls[0]?.[0]).toMatchObject({ advertiserId: "older", leadUnitPrice: 20 }));
});

it("does not submit the previous client's price while the next client's channels are loading or fail", async () => {
  let fail: (reason: Error) => void = () => undefined;
  api.listAdvertiserChannels.mockImplementation((id: string) => id === "latest"
    ? Promise.resolve([{ id: "a", leadUnitPrice: "10", leadCurrency: "UAH", links: [] }])
    : new Promise((_, reject) => { fail = reject; }));
  const user = userEvent.setup(), queryClient = createAppQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const load = vi.fn(async () => ({ unitPrice: "50" }));
  const { props } = renderSale({ initialChannelId: "channel-1", onLoadLeadPrice: load }, "v2", false, queryClient);
  const recent = await screen.findByRole("region", { name: "Recent buyers" });
  await user.click(within(recent).getByRole("radio", { name: /Latest/ }));
  await user.click(button("Leads"));
  await next(); await question("When and for how long?"); await timesKnown();
  await next(); await question("How much per lead?");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("10"));
  fireEvent.change(screen.getByRole("textbox", { name: "Lead count" }), { target: { value: "2" } });
  await next(); await question("Where is the post?");
  await user.click(screen.getByRole("radio", { name: /Add later/ }));
  await next(); await question("Review");
  await user.click(button("Edit Client")); vi.advanceTimersByTime(400);
  await user.click(await screen.findByRole("button", { name: /Older/ }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Client" })).toHaveValue("Older"));
  await next("Done"); await question("Review");
  await next("Record the sale");
  expect(props.onSubmit).not.toHaveBeenCalled();
  await act(async () => fail(new Error("offline")));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue(""));
  expect(props.onSubmit).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});

it("does not carry an automatic price to a newly typed client with the app query cache", async () => {
  api.listAdvertiserChannels.mockResolvedValue([{ id: "a", leadUnitPrice: "10", leadCurrency: "UAH", links: [] }]);
  const user = userEvent.setup(), queryClient = createAppQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const { props } = renderSale({ initialChannelId: "channel-1" }, "v2", false, queryClient);
  await user.click(within(await screen.findByRole("region", { name: "Recent buyers" })).getByRole("radio", { name: /Latest/ }));
  await user.click(button("Leads"));
  await next(); await question("When and for how long?"); await timesKnown();
  await next(); await question("How much per lead?");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("10"));
  fireEvent.change(screen.getByRole("textbox", { name: "Lead count" }), { target: { value: "2" } });
  await next(); await question("Where is the post?");
  await user.click(screen.getByRole("radio", { name: /Add later/ }));
  await next(); await question("Review");
  await user.click(button("Edit Client")); vi.advanceTimersByTime(400);
  fireEvent.change(screen.getByRole("textbox", { name: "Client" }), { target: { value: "Brand New Client" } });
  await next("Done"); await question("Review");
  await next("Record the sale");
  expect(props.onSubmit).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("");
});

it("keeps a lead price without a count when payment is later", async () => {
  const user = userEvent.setup(), leads = renderSale({ initialChannelId: "channel-1" });
  await user.click(button("Leads"));
  await next(); await question("When and for how long?"); await timesKnown();
  await next(); await question("How much per lead?");
  expect(screen.getByRole("switch", { name: "Paid later" })).toBeChecked();
  fireEvent.change(screen.getByRole("textbox", { name: "Price per lead" }), { target: { value: "6.5" } });
  await next(); await question("Where is the post?");
  await next(); await next("Record the sale");
  await waitFor(() => expect(leads.props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(leads.props.onSubmit).mock.calls[0][0]).toMatchObject({ dealKind: "LEADS", leadUnitPrice: 6.5, paymentLater: true });
  expect(vi.mocked(leads.props.onSubmit).mock.calls[0][0].leadCount).toBeUndefined();
});

it("records a leads deal without money and a sale in someone else's channel without publications", async () => {
  const user = userEvent.setup(), leads = renderSale({ initialChannelId: "channel-1" });
  await user.click(button("Leads"));
  await next();
  await question("When and for how long?");
  await timesKnown();
  await next();
  await question("How much per lead?");
  await user.click(screen.getByRole("switch", { name: "Paid later" }));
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

it("sends no post when the sale is made without one, and keeps the published post of an older draft", async () => {
  const saved = (postMode: string) => savedSale({ selectedChannelIds: ["channel-1"], postMode, networkPricingMode: "total", networkTotalPrice: "100",
    placements: [{ ...savedPlacement("channel-1", "a-24"), telegramPostId: "post-1" }] });
  const { props } = renderSale({ savedDrafts: saved("individual") });
  await openSaved();
  await toPost("100");
  expect(screen.getByText("Published post")).toBeVisible();
  await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements).toEqual([expect.objectContaining({ telegramPostId: "post-1", managedPostDraft: null })]);
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  cleanup();

  const second = renderSale({ savedDrafts: saved("individual") });
  await openSaved();
  await toPost("100");
  fireEvent.click(button("Remove"));
  fireEvent.click(screen.getByRole("radio", { name: /No post/ }));
  await next(); await next("Record the sale");
  await waitFor(() => expect(second.props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(second.props.onSubmit).mock.calls[0][0].placements).toEqual([expect.objectContaining({ telegramPostId: null, managedPostDraft: null, postPlan: "NONE" })]);
});

it.each([["Add later", "LATER"], ["No post", "NONE"]])("sends %s as it was chosen, also after the draft is opened again", async (name, postPlan) => {
  const open = () => renderSale({ initialChannelId: "channel-1" });
  const first = open();
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@first" } });
  await atPrice(); await next();
  await question("Where is the post?");
  fireEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  fireEvent.change(screen.getByPlaceholderText("Post text"), { target: { value: "My words" } });
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(name) }));
  await next(); await question("Review");
  expect(screen.getByText(name)).toBeVisible();
  first.unmount();
  const { props } = open();
  await continueDraft("@first"); await timesKnown(); await toPost("100");
  expect(screen.getByRole("radio", { name: new RegExp(name) })).toBeChecked();
  await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(props)).toEqual([expect.objectContaining({ postPlan, managedPostDraft: null })]);
  expect(JSON.stringify(sentPlacements(props))).not.toContain("My words");
});

it("records every placement that got no post as added later, and never sends a post together with the plan", async () => {
  const { props } = renderSale({ initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@first" } });
  await atPrice(); await next();
  await question("Where is the post?");
  // Next asks for nothing here.
  await next(); await question("Review");
  expect(screen.getByText("Add later")).toBeVisible();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(props)).toEqual([expect.objectContaining({ postPlan: "LATER", managedPostDraft: null, telegramPostId: null })]);
  cleanup();

  const some = renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1", "channel-2"], postMode: "individual", networkPricingMode: "total", networkTotalPrice: "100",
    placements: [savedPlacement("channel-1", "a-24", "Own post"), { ...savedPlacement("channel-2", "b-24"), postSource: "write" }] }) });
  await openSaved();
  await toPost("100"); await next(); await question("Review");
  expect(screen.getByText("Post added: 1 of 2")).toBeVisible();
  await next("Record the sale");
  await waitFor(() => expect(some.props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(some.props).map(item => [item.managedPostDraft?.text, item.postPlan])).toEqual([["Own post", undefined], [undefined, "LATER"]]);
});

it("records different answers for the placements of a sale whose time has passed", async () => {
  const past = (channelId: string, productId: string) => ({ ...savedPlacement(channelId, productId), date: "2026-06-10" });
  const { props } = renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1", "channel-2"], postMode: "shared", networkPricingMode: "total", networkTotalPrice: "100",
    placementDates: ["2026-06-10"], placementDateRange: { from: "2026-06-10", to: "2026-06-10" }, placements: [past("channel-1", "a-24"), past("channel-2", "b-24")] }) });
  await openSaved();
  await toPost("100");
  fireEvent.click(screen.getByRole("button", { name: /City.*Add later/ }));
  fireEvent.click(screen.getByRole("radio", { name: /No post/ }));
  await next(); await question("Review");
  expect(screen.getByText(/^No post: City/)).toBeVisible();
  expect(screen.getByText(/^Add later: News/)).toBeVisible();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(props).map(item => [item.channelId, item.postPlan])).toEqual([["channel-1", "NONE"], ["channel-2", "LATER"]]);
});

it("keeps /new in the link to the deal of an earlier checkout that got through", async () => {
  markAdSaleCheckoutUncertain();
  api.findCheckoutAttempt.mockResolvedValue({ recorded: true, saleId: "sale-1", placements: [] });
  renderSale({}, "v2", true);
  expect(await screen.findByRole("link", { name: "Open the deal" })).toHaveAttribute("href", "/new/ad-sales/sales?saleId=sale-1");
});

it("keeps the answers and the reason after a refused sale, and saves the draft on exit", async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn().mockRejectedValue(new ApiStreamError("The slot is taken", { status: 409 })), onSaveDraft = vi.fn().mockResolvedValue("draft-1");
  const { props } = renderSale({ initialChannelId: "channel-1", onSubmit, onSaveDraft });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next(); await timesKnown(); await next();
  await priced("100");
  await next(); await next();
  await next("Record the sale");
  await alertSays("The slot is taken");
  expect(button("Try again")).toBeEnabled();
  await user.click(button("Cancel"));
  await user.click(button("Save draft"));
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  // The saved draft carries the key the sale went out under, so another device sends it under the same one.
  const [{ key }] = JSON.parse(localStorage.getItem("telegram-ad-sale:sent-attempts:workspace-1")!);
  expect(onSaveDraft).toHaveBeenCalledWith(expect.objectContaining({ advertiserContact: "@newclient", checkoutKey: key }), undefined);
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
  expect(screen.getByRole("alert")).toHaveTextContent("given in грн, but the chosen channels sell in EUR");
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
  await priced("100");
};

it("closes an untouched slot without a question", async () => {
  const { props } = renderSale(slot);
  await atPrice();
  fireEvent.click(button("Cancel"));
  expect(props.onClose).toHaveBeenCalledOnce();
});

it.each([
  ["the price", async () => { await atPrice(); fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "120" } }); }],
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

const savedPlacement = (channelId: string, productId: string, text?: string) => createPlacementDraft({ channelId, date: "2026-06-16", time: "14:00", autoTime: null, timezone: "UTC",
  product: Object.values(products).flat().find(item => item.id === productId) as never, managedPostDraft: text ? { title: text, text, imageUrls: [], buttonRows: [] } : null });
const savedSale = (payload: object) => [{ id: "draft-1", title: "Unfinished", createdAt: "2026-06-14T10:00:00Z", updatedAt: "2026-06-14T10:00:00Z", payload: {
  advertiserContact: "@newclient", advertiserTelegram: "@newclient", accountId: "account-1", channelSelectionMode: "channels", placementDates: ["2026-06-16"], placementDateRange: { from: "2026-06-16", to: "2026-06-16" }, ...payload } }] as never;
const openSaved = async (name: string | RegExp = /Continue draft/) => {
  fireEvent.click(await screen.findByRole("button", { name: /Saved drafts/ }));
  // One row: a window that nobody answered leaves no draft of its own next to the saved one (#9895).
  fireEvent.click(await screen.findByRole("button", { name }));
  await question("When and for how long?");
};
const toPost = async (amount = "400") => {
  await next();
  await priced(amount);
  await next();
  await question("Where is the post?");
};

it("does not offer a retained post when the sale switches to someone else's channel", async () => {
  const user = userEvent.setup();
  renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], placements: [savedPlacement("channel-1", "a-24", "Own post")] }) });
  await openSaved();
  fireEvent.click(screen.getByRole("button", { name: "Step 1" }));
  await question("Who bought it?");
  await sellExternal(user);
  await next();
  fireEvent.change(screen.getByRole("textbox", { name: "Channel owner" }), { target: { value: "@publisher" } });
  await next();
  fireEvent.change(screen.getByRole("textbox", { name: "Amount received" }), { target: { value: "100" } });
  await next();
  expect(screen.queryByRole("button", { name: /send.*bot/i })).toBeNull();
});

it("names a draft kept in the workspace by its client and channels, without the English title of the classic window", async () => {
  const [empty] = savedSale({ advertiserContact: "", placements: [] }) as object[], [full] = savedSale({ advertiserContact: "@anna", selectedChannelIds: ["channel-1", "channel-2"], placements: [] }) as object[];
  renderSale({ savedDrafts: [{ ...empty, title: "Unfinished ad sale" }, { ...full, id: "draft-2", title: "@anna" }] as never });
  fireEvent.click(await screen.findByRole("button", { name: /Saved drafts: 2/ }));
  expect(await screen.findByText("No client yet")).toBeVisible();
  expect(screen.queryByText(/Unfinished ad sale/i)).toBeNull();
  expect(screen.queryByText("0 channels")).toBeNull();
  expect(screen.getByText("@anna")).toBeVisible();
  expect(screen.getByText("2 channels")).toBeVisible();
});

it("records both written posts of an older draft that was left on an unpicked published post", async () => {
  const aside = (channelId: string, productId: string, text: string) => ({ ...savedPlacement(channelId, productId),
    writtenPost: { draft: { title: text, text, imageUrls: [], buttonRows: [] }, separate: true } });
  const { props } = renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1", "channel-2"], postMode: "individual", networkPricingMode: "total", networkTotalPrice: "400",
    placements: [aside("channel-1", "a-24", "First ad"), aside("channel-2", "b-24", "Second ad")] }) });
  await openSaved();
  await toPost();
  await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => [item.channelId, item.managedPostDraft?.text])).toEqual([["channel-1", "First ad"], ["channel-2", "Second ad"]]);
});

it.each([["an older draft without a currency", undefined, "does not say in which currency"], ["a draft of the classic window", "UAH", "given in грн, but the chosen channels sell in EUR"]])(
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
  const clientRow = screen.getByRole("textbox", { name: /Client/ }).closest(".grid");
  expect(clientRow).toHaveClass("grid-cols-2");
  expect(clientRow).toContainElement(button("Sold by"));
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
  await priced("100");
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

it("shows loading while searching buyers and hides results for an earlier search", async () => {
  const search = vi.fn((query: string) => query === "alice"
    ? Promise.resolve([buyer("alice-other", "Alice Other", null)])
    : new Promise<never>(() => {}));
  renderSale({ onSearchAdvertisers: search as never });
  await screen.findByRole("region", { name: "Recent buyers" });
  const field = screen.getByRole("textbox", { name: /Client/ });
  fireEvent.change(field, { target: { value: "alice" } });
  expect(screen.getByText("Loading…")).toBeVisible();
  expect(await screen.findByText("Alice Other")).toBeVisible();
  expect(screen.queryByText("Loading…")).toBeNull();
  fireEvent.change(field, { target: { value: "bob" } });
  expect(screen.queryByText("Alice Other")).toBeNull();
  expect(screen.getByText("Loading…")).toBeVisible();
  await waitFor(() => expect(search).toHaveBeenCalledWith("bob"));
});

it("stops showing buyer search loading when the search fails", async () => {
  renderSale({ onSearchAdvertisers: vi.fn().mockRejectedValue(new Error("offline")) });
  await screen.findByRole("region", { name: "Recent buyers" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "alice" } });
  expect(screen.getByText("Loading…")).toBeVisible();
  expect(await screen.findByText(/Could not search clients/)).toBeVisible();
  expect(screen.queryByText("Loading…")).toBeNull();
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

it.each([["New (internal)", "New"], ["New (external)", "External"], ["Collaborator.pro", "Collaborator"]])("closes the origin %s as %s and keeps the full name in the list", async (full, short) => {
  const user = userEvent.setup();
  renderSale();
  await user.click(button("Origin"));
  await user.click(await screen.findByRole("option", { name: name => name.endsWith(full) }));
  expect(screen.getByTitle(full)).toHaveTextContent(new RegExp(`^${short}$`));
  await user.click(button("Origin"));
  expect(await screen.findByRole("option", { name: name => name.endsWith(full), selected: true })).toBeVisible();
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
  await priced("100");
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
  fireEvent.click(button("Edit When"));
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
  await priced("200");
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

it.each([["picked", () => fireEvent.click(button("18:00")), "18:00"], ["typed", () => { fireEvent.click(button("Own time")); type(screen.getByLabelText("Own time"), "15:45"); }, "15:45"]])(
  "counts a time %s by hand in the steps as confirmed", async (_, choose, time) => {
    schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [free("14:00"), free("18:00")] });
    const first = renderSale({ initialChannelId: "channel-1" });
    type(screen.getByRole("textbox", { name: /Client/ }), "@newclient");
    await next();
    await waitFor(() => expect(button("14:00")).toHaveAttribute("aria-pressed", "true"));
    choose();
    await waitFor(() => expect(storedPlacements()).toEqual([expect.objectContaining({ time, autoTime: null })]));
    first.unmount();
    await reopenDraft();
    expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull();
    await next();
    await question("How much is it?");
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
  await priced("100");
  await next(); await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const [sent] = vi.mocked(props.onSubmit).mock.calls[0][0].placements;
  expect(sent.scheduledAt).toBe("2026-06-15T12:00:00.000Z");
  expect(sent).not.toHaveProperty("autoTime");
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
  fireEvent.click(button("Edit Where"));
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
  const key = "telegram-ad-sales:draft:workspace-1";
  await waitFor(() => expect(localStorage.getItem(key)).toContain('"assignedMemberId":""'));
  const kept = localStorage.getItem(key)!;
  await user.click(button("Cancel"));
  await user.click(button("Save draft"));
  await waitFor(() => expect(onSaveDraft).toHaveBeenCalled());
  const payload = onSaveDraft.mock.calls[0][0];
  first.unmount();

  // The draft kept in the workspace. Continued and not changed, it leaves no copy in the browser.
  expect(localStorage.getItem(key)).toBeNull();
  const saved = renderSale({ savedDrafts: savedSale(payload) });
  await waitFor(() => expect(saved.client.isFetching()).toBe(0));
  await openSaved();
  await next("Back"); await next("Back");
  expect(seller()).toHaveTextContent("Not assigned");
  saved.unmount();
  expect(localStorage.getItem(key)).toBeNull();

  // The draft kept in the browser, as it was before it was saved, goes all the way to the request.
  localStorage.setItem(key, kept);
  const { props } = renderSale();
  await user.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("When and for how long?");
  await next();
  await priced("100");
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

it("defaults the seller when a pending draft replaces an explicitly unassigned sale", async () => {
  const user = userEvent.setup();
  renderSale({ savedDrafts: savedSale({ sellerChosen: false, assignedMemberId: "", placements: [] }) });
  const seller = () => screen.getByRole("button", { name: "Sold by" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@client" } });
  await waitFor(() => expect(seller()).toHaveTextContent("Sam"));
  await user.click(seller());
  await user.click(await screen.findByRole("option", { name: "Not assigned" }));
  fireEvent.click(button(/Saved drafts/));
  fireEvent.click((await screen.findAllByRole("button", { name: /Continue draft/ })).at(-1)!);
  await question("In which channels?"); await next("Back");
  await waitFor(() => expect(seller()).toHaveTextContent("Sam"));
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
  refuse(Object.assign(new Error("The slot is taken"), { code: "BAD_REQUEST" }));
  expect(await screen.findByText(/Regular/)).toBeVisible();
});

it("sends the sale as it is when the search never answers", async () => {
  const { props } = renderSale({ ...slot, onSearchAdvertisers: vi.fn(() => new Promise<never>(() => {})) });
  await typeRegular();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce(), { timeout: 4_000 });
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ advertiserId: null, createAdvertiser: true, advertiserTelegram: "@regular" });
}, 10_000);

const withBot = { systemBotConnected: true, systemBotUsername: "sys_bot", systemBotWorkspaceId: "workspace-1" };
let asked = 0;
/** Asks the bot for a post and returns what makes it come. */
const askBot = async (name = "Get the post from the bot") => {
  let come!: () => Promise<void>;
  bot.startPostImport.mockResolvedValue({ workflowId: `import-${asked += 1}` });
  bot.cancelPostImport.mockResolvedValue({});
  bot.readPostImport.mockReturnValue(new Promise(resolve => { come = () => act(async () => resolve({ status: "COMPLETED", ready: true,
    drafts: [{ title: "Late", text: "Late post", imageUrls: [], buttonRows: [] }] })); }));
  fireEvent.click(button(name));
  await waitFor(() => expect(bot.readPostImport).toHaveBeenCalled());
  return () => come();
};
const sentPlacements = (props: Props) => vi.mocked(props.onSubmit).mock.calls[0][0].placements;

it("puts a post that came after Back into the placements as they are then, and changes nothing else in them", async () => {
  const user = userEvent.setup(), { props } = renderSale({ initialChannelId: "channel-1", ...withBot });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await atPrice(); await next();
  await question("Where is the post?");
  const come = await askBot();
  await next("Back"); await next("Back"); await next("Back");
  await question("In which channels?");
  await user.click(await screen.findByRole("checkbox", { name: /News/ }));
  await next();
  await question("When and for how long?");
  // The first channel's 18:00 is sold in the second one, so another time is chosen while the post is on its way.
  await waitFor(() => expect(button("14:00")).toHaveAttribute("aria-pressed", "true"));
  await next();
  await question("How much is it?");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("400"));
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "350" } });
  await come();
  await next(); await question("Where is the post?");
  expect(screen.getAllByText("Late post")[0]).toBeVisible();
  await next(); await question("Review");
  expect(screen.getByText("From the bot")).toBeVisible();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].paymentAmount).toBe(350);
  expect(sentPlacements(props).map(item => [item.channelId, item.scheduledAt, item.managedPostDraft?.text])).toEqual([
    ["channel-1", "2026-06-15T14:00:00.000Z", "Late post"], ["channel-2", "2026-06-15T14:00:00.000Z", "Late post"]]);
});

const IMPORT = "telegram-system-bot-post-import:workspace-1:single";
const storedImports = () => Object.keys(localStorage).filter(key => key.startsWith(IMPORT) && !/:(owner|row)$/.test(key)).map(key => localStorage.getItem(key));
const toWaiting = async (client: string) => {
  fireEvent.change(await screen.findByRole("textbox", { name: /Client/ }), { target: { value: client } });
  await atPrice(); await next();
  await question("Where is the post?");
  return askBot();
};
const continueDraft = async (client: string) => {
  fireEvent.click(await screen.findByRole("button", { name: `Continue draft ${client}` }));
  await question("When and for how long?");
};

it("gives the post after a reload only to the draft that waited for it", async () => {
  const open = () => renderSale({ initialChannelId: "channel-1", ...withBot });
  const first = open();
  fireEvent.change(await screen.findByRole("textbox", { name: /Client/ }), { target: { value: "@second" } });
  await next(); await question("When and for how long?");
  first.unmount();
  const before = open();
  fireEvent.click(await screen.findByRole("button", { name: "Create new" }));
  const come = await toWaiting("@first");
  before.unmount();

  // Another draft neither reads the post nor shows it, also when it has already come.
  const another = open();
  await come();
  bot.readPostImport.mockClear();
  await continueDraft("@second");
  await timesKnown(); await toPost("100");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1_500)); });
  expect(bot.readPostImport).not.toHaveBeenCalled();
  expect(button("Get the post from the bot")).toBeVisible();
  expect(bot.cancelPostImport).not.toHaveBeenCalled();
  await next(); await next("Record the sale");
  await waitFor(() => expect(another.props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(another.props).map(item => item.managedPostDraft)).toEqual([null]);
  expect(storedImports()).toEqual([`import-${asked}`]);
  another.unmount();

  // The post is still there for the sale that asked for it.
  const same = open();
  await continueDraft("@first");
  await timesKnown(); await toPost("100");
  expect((await screen.findAllByText("Late post"))[0]).toBeVisible();
  await next(); await next("Record the sale");
  await waitFor(() => expect(same.props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(same.props).map(item => item.managedPostDraft?.text)).toEqual(["Late post"]);
  expect(storedImports()).toEqual([]);
});

it("does not give an old import that names no draft to any sale", async () => {
  localStorage.setItem(IMPORT, "old-import");
  localStorage.setItem(`${IMPORT}:owner`, "ad-sale");
  bot.readPostImport.mockResolvedValue({ status: "COMPLETED", ready: true, drafts: [{ title: "Old", text: "Old post", imageUrls: [], buttonRows: [] }] });
  renderSale({ initialChannelId: "channel-1", ...withBot });
  fireEvent.change(await screen.findByRole("textbox", { name: /Client/ }), { target: { value: "@first" } });
  await atPrice(); await next();
  await question("Where is the post?");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1_500)); });
  expect(bot.readPostImport).not.toHaveBeenCalled();
  expect(button("Get the post from the bot")).toBeVisible();
});

/** A slot pressed on the calendar of a client: the window has nothing left to ask but the post. */
const openForClient = async () => {
  const view = renderSale({ ...slot, ...withBot, initialAdvertiser: buyer("regular", "Regular", "2026-06-01") as never });
  await atPrice(); await next();
  await question("Where is the post?");
  return view;
};
const localDrafts = () => (JSON.parse(localStorage.getItem("telegram-ad-sales:draft:workspace-1") ?? "{}") as { drafts?: { id: string; form: { placements: SalePlacementDraft[] } }[] }).drafts ?? [];

it.each([["Add later", "later"], ["No post", "none"]])("keeps a draft of a sale where only «%s» was answered", async (name, source) => {
  await openForClient();
  expect(localDrafts()).toEqual([]);
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(name) }));
  await waitFor(() => expect(localDrafts().map(draft => draft.form.placements.map(item => item.postSource))).toEqual([[source]]));
});

it("keeps a draft of a sale where only the bot was asked, and the post finds it after a reload", async () => {
  const first = await openForClient();
  const come = await askBot();
  await waitFor(() => expect(localDrafts()).toHaveLength(1));
  first.unmount();
  renderSale({ ...slot, ...withBot });
  fireEvent.click(await screen.findByRole("button", { name: /^Continue draft/ }));
  await question("When and for how long?");
  await come();
  await waitFor(() => expect(localDrafts()[0].form.placements[0].managedPostDraft?.text).toBe("Late post"));
});

const ownPost = (text: string) => ({ title: text, text, imageUrls: [], buttonRows: [] });
it.each<[string, object, Partial<SalePlacementDraft>, string | null]>([
  ["with its post", { postMode: "shared" }, { managedPostDraft: ownPost("Own post") }, "Own post"],
  ["with the post kept aside", { postMode: "individual" }, { writtenPost: { draft: ownPost("Aside post"), separate: true } }, "Aside post"],
  ["with a link for its post", { postMode: "shared" }, { managedPostDraft: ownPost("Join {{invite_link}}"), inviteLinkUrl: "https://t.me/+client" }, "https://t.me/+client"],
  ["left without a post", { postMode: "none" }, { managedPostDraft: ownPost("Own post") }, null],
])("opens an older saved draft %s, and makes no copy of it until something is answered", async (_name, form, placement, text) => {
  renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], networkPricingMode: "total", networkTotalPrice: "100", ...form,
    placements: [{ ...savedPlacement("channel-1", "a-24"), ...placement }] }) });
  await openSaved();
  await toPost("100");
  if (text) expect((await screen.findAllByText(new RegExp(text.replace(/[+.]/g, "\\$&"))))[0]).toBeVisible();
  else expect(screen.getByRole("radio", { name: /No post/ })).toBeChecked();
  expect(localDrafts()).toEqual([]);
  // The answer about the post alone is a change of this very draft.
  fireEvent.click(screen.getByRole("radio", { name: /Add later/ }));
  await waitFor(() => expect(localDrafts().map(draft => [draft.id, draft.form.placements[0].postSource])).toEqual([["draft-1", "later"]]));
});

it("forgets the import together with its deleted draft", async () => {
  const first = renderSale({ initialChannelId: "channel-1", ...withBot });
  await toWaiting("@first");
  first.unmount();
  renderSale({ initialChannelId: "channel-1", ...withBot });
  fireEvent.click(await screen.findByRole("button", { name: "Delete draft @first" }));
  expect(bot.cancelPostImport).toHaveBeenCalledExactlyOnceWith(`import-${asked}`);
  expect(storedImports()).toEqual([]);
});

it("does not put the post one sale waits for into the draft of another", async () => {
  const { props } = renderSale({ initialChannelId: "channel-1", ...withBot, savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], postMode: "shared",
    networkPricingMode: "total", networkTotalPrice: "100", placements: [savedPlacement("channel-1", "a-24", "Own post")] }) });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@another" } });
  await atPrice(); await next();
  await question("Where is the post?");
  const come = await askBot();
  await next("Back"); await next("Back"); await next("Back"); await next("Back");
  await openSaved("Continue draft @newclient");
  await come();
  await toPost("100"); await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(props).map(item => item.managedPostDraft?.text)).toEqual(["Own post"]);
  // It waits for its own sale, which is still among the drafts.
  expect(storedImports()).toEqual([`import-${asked}`]);
});

it.each([["discarded", async () => { fireEvent.click(button("Cancel")); fireEvent.click(await screen.findByRole("button", { name: "Delete draft" })); }],
  ["recorded", async () => { await next(); await next("Record the sale"); }]])("gives up the post from the bot when the sale is %s", async (_name, end) => {
  const { props } = renderSale({ initialChannelId: "channel-1", ...withBot });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@another" } });
  await atPrice(); await next();
  await question("Where is the post?");
  await askBot();
  await end();
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  expect(bot.cancelPostImport).toHaveBeenCalledExactlyOnceWith(`import-${asked}`);
  expect(storedImports()).toEqual([]);
});

it.each([["link", "Join https://t.me/+mine"], ["text", "My words https://t.me/+own"]])("keeps the %s changed by hand while another post was asked for", async (what, text) => {
  const { props } = renderSale({ ...withBot, savedDrafts: savedSale({ leads: true, leadPrice: "50", leadCount: "20", leadCurrency: "UAH", selectedChannelIds: ["channel-1"],
    postMode: "shared", placements: [savedPlacement("channel-1", "a-24", "Join https://t.me/+own")] }) });
  await openSaved();
  await next(); await question("How much per lead?");
  await next(); await question("Where is the post?");
  const come = await askBot("Get another post");
  if (what === "link") {
    const link = screen.getByRole("textbox", { name: /Link in the post/ });
    fireEvent.change(link, { target: { value: "https://t.me/+mine" } });
    fireEvent.click(button("Save"));
  } else {
    fireEvent.click(button("Edit"));
    fireEvent.change(screen.getByPlaceholderText("Post text"), { target: { value: text } });
  }
  expect(screen.queryByText(/Waiting for the post/)).toBeNull();
  expect(bot.cancelPostImport).toHaveBeenCalledExactlyOnceWith(`import-${asked}`);
  await come();
  await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(props).map(item => item.managedPostDraft?.text)).toEqual([text]);
  expect(storedImports()).toEqual([]);
});

it("keeps an edit made after the window was opened again, when the bot was asked before it was closed", async () => {
  const open = () => renderSale({ initialChannelId: "channel-1", ...withBot });
  const toOwnPost = async () => { await continueDraft("@first"); await timesKnown(); await toPost("100"); };
  const first = open();
  await (await toWaiting("@first"))();
  expect(screen.getAllByText("Late post")[0]).toBeVisible();
  let started!: (value: unknown) => void;
  bot.startPostImport.mockReturnValue(new Promise(resolve => { started = resolve; }));
  bot.readPostImport.mockReturnValue(new Promise(() => undefined));
  fireEvent.click(button("Edit"));
  fireEvent.click(button("Get another post"));
  first.unmount();

  const second = open();
  await toOwnPost();
  expect(screen.getAllByText("Late post")[0]).toBeVisible();
  await act(async () => started({ workflowId: "import-late" }));
  // Nobody waits for that post any more: the start was given up with its window.
  expect(screen.queryByText(/Waiting for the post/)).toBeNull();
  fireEvent.click(button("Edit"));
  fireEvent.change(screen.getByPlaceholderText("Post text"), { target: { value: "My words" } });
  expect(bot.cancelPostImport).toHaveBeenCalledExactlyOnceWith("import-late");
  expect(storedImports()).toEqual([]);
  await next("Back"); await question("How much is it?");
  second.unmount();

  const third = open();
  bot.readPostImport.mockReset();
  bot.readPostImport.mockResolvedValue({ status: "COMPLETED", ready: true, drafts: [{ title: "Other", text: "Other post", imageUrls: [], buttonRows: [] }] });
  await toOwnPost();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1_500)); });
  expect(bot.readPostImport).not.toHaveBeenCalled();
  await next(); await next("Record the sale");
  await waitFor(() => expect(third.props.onSubmit).toHaveBeenCalledOnce());
  expect(sentPlacements(third.props).map(item => item.managedPostDraft?.text)).toEqual(["My words"]);
});

it("holds Next, the progress bar and the record while the typed link of the client is not accepted", async () => {
  const { props } = renderSale({ ...withBot, savedDrafts: savedSale({ leads: true, leadPrice: "50", leadCount: "20", leadCurrency: "UAH", selectedChannelIds: ["channel-1"],
    postMode: "shared", placements: [savedPlacement("channel-1", "a-24", "Join https://t.me/+own")] }) });
  await openSaved();
  await next(); await question("How much per lead?");
  await next(); await question("Where is the post?");
  const type = (value: string) => { const link = screen.getByRole("textbox", { name: /Link in the post/ }); fireEvent.change(link, { target: { value } }); fireEvent.blur(link); };
  type("https://example.com/client");
  await next();
  await question("Where is the post?");
  expect(screen.getByText(/The new link is not in the post yet/)).toBeVisible();
  // Back and over the progress bar to the review: the same question stops it.
  await next("Back"); await question("How much per lead?");
  fireEvent.click(button("Step 6"));
  await question("Where is the post?");
  expect(screen.getByRole("textbox", { name: /Link in the post/ })).toHaveValue("https://example.com/client");
  type("https://t.me/+client");
  fireEvent.click(button("Save"));
  await next(); await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const [{ managedPostDraft }] = sentPlacements(props);
  expect(managedPostDraft).toMatchObject({ text: "Join https://t.me/+client" });
  expect(JSON.stringify(managedPostDraft)).not.toContain("openLink");
});

it("says in the review where the post came from: the last one chosen", async () => {
  const user = userEvent.setup();
  renderSale({ ...withBot, savedDrafts: savedSale({ leads: true, leadPrice: "50", leadCount: "20", leadCurrency: "UAH", selectedChannelIds: ["channel-1"],
    postMode: "shared", placements: [savedPlacement("channel-1", "a-24")] }) });
  await openSaved();
  await next(); await question("How much per lead?");
  await next(); await question("Where is the post?");
  await (await askBot())();
  expect(screen.getByRole("button", { name: "Send to bot" })).toBeVisible();
  await next(); await question("Review");
  expect(screen.queryByRole("button", { name: "Send to bot" })).toBeNull();
  expect(screen.getByText("From the bot")).toBeVisible();
  fireEvent.click(button("Edit Post"));
  await question("Where is the post?");
  await user.click(screen.getByRole("radio", { name: /Saved creative/ }));
  await user.click(button("Saved creative"));
  await user.click(await screen.findByRole("option", { name: "Best one" }));
  await next("Done"); await question("Review");
  expect(screen.queryByText("From the bot")).toBeNull();
  expect(screen.getByText("Saved creative")).toBeVisible();
});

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
  await priced("400");
  await next(); await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => item.scheduledAt)).toEqual(["2026-06-15T19:05:00.000Z", "2026-06-15T19:05:00.000Z"]);
});

it.each([
  // 22:30 UTC is already the 16th in Kyiv.
  ["", "2026-06-15T22:30", ["2026-06-15T21:00", "2026-06-16T15:10"], "18:10"],
  // The clocks go back that night: the same 18:10 is an hour later in UTC.
  [", also on the day the clocks change", "2026-10-24T22:30", ["2026-10-24T15:10", "2026-10-25T16:10"], "18:10"],
])("chooses the day in the zone of the workspace, not in UTC%s", async (_, now, slots, time) => {
  vi.setSystemTime(new Date(`${now}:00.000Z`));
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": slots.map(at => ad(at)) });
  const { props } = renderSale({ initialChannelId: "channel-1", workspaceTimezone: "Europe/Kyiv" });
  await next();
  await question("When and for how long?");
  await waitFor(() => expect(chosen()).toEqual(["Today", time, "1/24"]));
  await next();
  await priced("100");
  await next(); await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements[0].scheduledAt).toBe(`${slots[1]}:00.000Z`);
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
  await priced("1050");
  expect(screen.queryByRole("button", { name: /price list/i })).toBeNull();
  await next("Back"); await next("Back");
  fireEvent.click(await screen.findByRole("checkbox", { name: /City/ }));
  await next("Next: 1 channel"); await timesKnown(); await next();
  await priced("950");
  await next("Back"); await next("Back");
  fireEvent.click(await screen.findByRole("checkbox", { name: /City/ }));
  await next("Next: 2 channels"); await timesKnown(); await next();
  await priced("1050");
  await next(); await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const sent = vi.mocked(props.onSubmit).mock.calls[0][0];
  expect(sent).toMatchObject({ paymentAmount: 1050, priceAllocation: { totalAmount: 1050 } });
  expect(sent.placements.reduce((sum, item) => sum + Math.round((item.agreedPrice ?? 0) * 100), 0)).toBe(105000);
});

it("keeps a typed total for other channels, and does not take an erased one for the old price", async () => {
  await toPrice({ "a-24": "100.41", "b-24": "950.41" });
  await priced("1050");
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

/** The server: one deal per key, a repeat of it returns the same deal, other answers under the key are refused. */
function saleServer() {
  type Sent = Parameters<Props["onSubmit"]>[0];
  const deals = new Map<string, { id: string; sent: Sent; postReady: boolean }>();
  const server = {
    deals, link: "ok" as "ok" | "lost" | "late" | "silent", postsWork: true, late: undefined as (() => void) | undefined,
    paid: () => [...deals.values()].map(deal => deal.sent.paymentAmount),
    record(key: string, sent: Sent) {
      const known = deals.get(key), terms = (item: Sent) => JSON.stringify([item.paymentAmount, item.placements.map(place => place.scheduledAt)]);
      if (known && (sent.rejectReplay || terms(known.sent) !== terms(sent))) throw Object.assign(new Error("Key used"), { code: "AD_SALE_CHECKOUT_KEY_USED" });
      const deal = known ?? { id: `sale-${deals.size + 1}`, sent, postReady: false };
      deal.postReady = server.postsWork;
      deals.set(key, deal);
      return { sale: { id: deal.id } as never };
    },
    onSubmit: vi.fn(async (sent: Sent) => {
      const { key } = markAdSaleCheckoutUncertain();
      if (server.link === "late") { server.late = () => void server.record(key, sent); throw new Error("Failed to fetch"); }
      const answer = server.record(key, sent);
      if (server.link !== "ok") throw new Error("Failed to fetch");
      clearAdSaleCheckoutAttempt(key);
      return answer;
    }),
  };
  api.findCheckoutAttempt.mockImplementation(async (key: string) => {
    if (server.link === "silent") throw new Error("Network Error");
    const deal = deals.get(key);
    return deal ? { recorded: true, saleId: deal.id, placements: deal.sent.placements.map(({ channelId, scheduledAt }) => ({ channelId, scheduledAt, postReady: deal.postReady })) }
      : { recorded: false, saleId: null };
  });
  return server;
}
const soldNow = () => schedule.occurrencesByChannels.mockResolvedValue(Object.fromEntries(["channel-1", "channel-2"].map(id => [id, [{ ...ad("2026-06-15T14:00"), adSold: true }, ad("2026-06-15T18:10")]])));
async function toRecord(server: ReturnType<typeof saleServer>) {
  const view = await toPrice({ "a-24": "100", "b-24": "300" }, { onSubmit: server.onSubmit });
  await priced("400");
  await next(); await next();
  return view;
}

it("lets a sale with a lost answer go again without a warning about a possible copy", async () => {
  const server = saleServer(), { props } = await toRecord(server);
  server.link = "late";
  await next("Record the sale");
  await alertSays("the server has no deal yet");
  expect(screen.queryByText(/may have been created/)).toBeNull();
  server.link = "ok";
  await next("Try again");
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  expect(server.paid()).toEqual([400]);
});

/** Keeps one draft, as the workspace does. */
function draftStore() {
  const kept: { payload?: { checkoutKey?: string } } = {};
  return { kept, onSaveDraft: vi.fn(async (payload: object) => { kept.payload = payload; return "draft-1"; }) as never,
    rows: () => [{ ...(savedSale({}) as object[])[0], payload: kept.payload }] as never };
}
const saveOnExit = async () => {
  vi.advanceTimersByTime(400);
  fireEvent.click(button("Cancel"));
  fireEvent.click(await screen.findByRole("button", { name: "Save draft" }));
};
/** The draft just saved is opened again, in the same page or after a reload. */
const openAgain = async (how: string, view: ReturnType<typeof renderSale>, props: Partial<Props>) => {
  await waitFor(() => expect(view.props.onClose).toHaveBeenCalled());
  vi.mocked(view.props.onClose).mockClear();
  let current = view;
  if (how === "after a reload") {
    view.unmount(); sessionStorage.clear();
    current = renderSale({ ...view.props, ...props });
  } else { view.change({ open: false }); view.change(props); }
  await openSaved();
  return current;
};

it.each(["on the same screen", "in the window opened again", "after a reload"])("sends a sale with a lost answer once more under its key after «Save draft», %s", async how => {
  const server = saleServer(), store = draftStore();
  let view = renderSale({ initialChannelId: "channel-1", onSubmit: server.onSubmit, onSaveDraft: store.onSaveDraft });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await atPrice(); await next(); await next();
  server.link = "silent";
  await next("Record the sale");
  await alertSays("The server did not answer");
  await saveOnExit();
  await waitFor(() => expect(view.props.onClose).toHaveBeenCalled());
  server.link = "ok";
  if (how === "on the same screen") {
    vi.mocked(view.props.onClose).mockClear();
    fireEvent.click(await screen.findByRole("button", { name: "Continue editing" }));
    await next("Try again");
  } else {
    view = await openAgain(how, view, { savedDrafts: store.rows() });
    await toPost("100"); await next(); await next("Record the sale");
  }
  // The same sale is known as sent, so it is done, not refused as another one.
  await waitFor(() => expect(view.props.onClose).toHaveBeenCalled());
  expect([...server.deals.keys()]).toEqual([store.kept.payload!.checkoutKey]);
});

it.each([["had not reached the server", "late"], ["was recorded", "silent"]] as const)("sends each of two sales under its own key when one was saved over the other in another tab and its first request %s", async (_, lost) => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [ad("2026-06-16T14:00"), ad("2026-06-15T14:00")] });
  // The second tab has read the draft with sale A before it was saved over.
  const read = savedSale({ checkoutKey: "key-a", advertiserContact: "@sale_a", advertiserTelegram: "@sale_a", selectedChannelIds: ["channel-1"], networkPricingMode: "total", networkTotalPrice: "150", priceTyped: true, placements: [savedPlacement("channel-1", "a-24")] });
  const server = saleServer(), store = draftStore(), ask = async (view: ReturnType<typeof renderSale>, sum: string) => {
    await openSaved(); await toPost(sum); await next();
    // Nothing of this sale was taken for another one that was sent.
    await next("Record the sale");
    await waitFor(() => expect(view.props.onClose).toHaveBeenCalled());
    view.unmount();
  };
  const first = renderSale({ initialChannelId: "channel-1", savedDrafts: read, onSubmit: server.onSubmit, onSaveDraft: store.onSaveDraft });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@sale_b" } });
  await atPrice(); await next(); await next();
  server.link = lost;
  await next("Record the sale");
  await screen.findByRole("alert");
  await saveOnExit();
  await waitFor(() => expect(first.props.onClose).toHaveBeenCalled());
  first.unmount();
  server.link = "ok";
  const keyB = store.kept.payload!.checkoutKey;

  sessionStorage.clear();
  await ask(renderSale({ savedDrafts: read, onSubmit: server.onSubmit }), "150");
  sessionStorage.clear();
  await ask(renderSale({ savedDrafts: store.rows(), onSubmit: server.onSubmit }), "100");
  expect([...server.deals].map(([key, deal]) => [key, deal.sent.advertiserTelegram]).sort()).toEqual([["key-a", "@sale_a"], [keyB, "@sale_b"]].sort());
});

it("sends a sale from this screen under the key its saved draft carries to other devices", async () => {
  const server = saleServer(), store = draftStore();
  await toPrice({ "a-24": "100", "b-24": "300" }, { onSubmit: server.onSubmit, onSaveDraft: store.onSaveDraft });
  await priced("400"); await next(); await next();
  await saveOnExit();
  await waitFor(() => expect(store.kept.payload).toBeDefined());
  fireEvent.click(await screen.findByRole("button", { name: "Continue editing" }));
  await next("Record the sale");
  await waitFor(() => expect([...server.deals.keys()]).toEqual([store.kept.payload!.checkoutKey]));
});

it.each(["in the window opened again", "after a reload"])("brings the post asked from the bot into the draft saved meanwhile, %s", async how => {
  const store = draftStore(), view = renderSale({ initialChannelId: "channel-1", ...withBot, onSaveDraft: store.onSaveDraft });
  const come = await toWaiting("@first");
  await saveOnExit();
  await openAgain(how, view, { savedDrafts: store.rows() });
  expect(bot.cancelPostImport).not.toHaveBeenCalled();
  await come();
  await toPost("100");
  expect((await screen.findAllByText("Late post"))[0]).toBeVisible();
  await waitFor(() => expect(storedImports()).toEqual([]));
});

it.each(["before the next press", "while its time is being checked"])("does not take its own deal, recorded %s, for a slot sold to somebody else", async when => {
  const server = saleServer(), { props } = await toRecord(server);
  server.link = "late";
  await next("Record the sale");
  await screen.findByRole("alert");
  server.link = "ok";
  if (when === "before the next press") { server.late!(); soldNow(); }
  else schedule.occurrencesByChannels.mockImplementation(async () => { server.late!(); soldNow(); return schedule.occurrencesByChannels(); });
  await next("Try again");
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  expect([...server.deals.values()].map(deal => deal.sent.placements[0].scheduledAt)).toEqual(["2026-06-15T14:00:00.000Z"]);
});

it("keeps its suggested time while it is not known what became of the sale", async () => {
  const server = saleServer(), { client } = await toRecord(server);
  server.link = "silent";
  await next("Record the sale");
  await alertSays("The server did not answer");
  soldNow();
  await act(async () => { await client.invalidateQueries(); await new Promise(resolve => setTimeout(resolve)); });
  expect(screen.getByText("Today 14:00 · 1/24")).toBeVisible();
  await next("Try again");
  await alertSays("The server did not answer");
  expect(server.onSubmit).toHaveBeenCalledOnce();
});

/** From the review to the price and back. */
async function changeAmount(value: string) {
  fireEvent.click(button("Step 4"));
  vi.advanceTimersByTime(400);
  fireEvent.change(amount(), { target: { value } });
  fireEvent.click(button("Step 6"));
  vi.advanceTimersByTime(400);
}

it("keeps the answers changed after a sale that got through, and makes a second deal only when asked to", async () => {
  const server = saleServer(), { props } = await toRecord(server);
  server.link = "silent";
  await next("Record the sale");
  await screen.findByRole("alert");
  server.link = "ok";
  await changeAmount("500");
  // However many times it is pressed, there is one paid deal and the changed form.
  for (let press = 0; press < 3; press++) {
    await next("Try again");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("already recorded with the earlier answers"));
    await waitFor(() => expect(button("Try again")).toBeEnabled());
  }
  expect(server.paid()).toEqual([400]);
  expect(props.onClose).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "Open the deal" })).toHaveAttribute("href", "/ad-sales/sales?saleId=sale-1");
  fireEvent.click(button("Record as a new one"));
  await next("Record the sale");
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  expect(server.paid()).toEqual([400, 500]);
});

it.each([["no post", () => fireEvent.click(screen.getByRole("radio", { name: /No post/ }))],
  ["a post written here", () => { fireEvent.click(screen.getByRole("radio", { name: /Write here/ })); fireEvent.change(screen.getByPlaceholderText("Post text"), { target: { value: "My words" } }); }],
])("keeps %s chosen after a sale with a lost answer, says that the deal has the earlier one, and makes no second deal", async (_, choose) => {
  const server = saleServer();
  const { props } = renderSale({ onSubmit: server.onSubmit, initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@first" } });
  await atPrice(); await next();
  await question("Where is the post?");
  await next(); await question("Review");
  server.link = "silent";
  await next("Record the sale");
  await alertSays("The server did not answer");
  server.link = "ok";
  fireEvent.click(button("Back"));
  await question("Where is the post?");
  choose();
  await next(); await question("Review");
  for (let press = 0; press < 2; press++) {
    await next("Try again");
    await alertSays("already recorded with the earlier answers");
    await waitFor(() => expect(button("Try again")).toBeEnabled());
  }
  expect(screen.getByRole("link", { name: "Open the deal" })).toHaveAttribute("href", "/ad-sales/sales?saleId=sale-1");
  expect(props.onClose).not.toHaveBeenCalled();
  expect(server.onSubmit).toHaveBeenCalledOnce();
  expect([...server.deals.values()].map(deal => deal.sent.placements.map(item => item.postPlan))).toEqual([["LATER"]]);
});

it("does not call a sale done while its post is not scheduled, and the next press schedules it", async () => {
  const server = saleServer();
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [ad("2026-06-16T14:00")] });
  const { props } = renderSale({ onSubmit: server.onSubmit, savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], networkPricingMode: "total", networkTotalPrice: "100", placements: [savedPlacement("channel-1", "a-24", "First ad")] }) });
  await openSaved(); await timesKnown();
  await next();
  await priced("100");
  await next(); await next();
  server.link = "lost"; server.postsWork = false;
  await next("Record the sale");
  await alertSays("The deal is recorded, but its post is not scheduled");
  expect(props.onClose).not.toHaveBeenCalled();
  server.link = "ok"; server.postsWork = true;
  await next("Try again");
  await waitFor(() => expect(props.onClose).toHaveBeenCalled());
  expect([...server.deals.values()]).toMatchObject([{ postReady: true, sent: { paymentAmount: 100 } }]);
});

/** The checkout of the pages behind the window, over a server that compares the posts too. */
function realCheckout() {
  type Sent = { placements: { telegramPostId?: string | null }[]; payment: { idempotencyKey: string } };
  const deals = new Map<string, { id: string; post?: string | null }>(), server = { deals, loseAnswer: false, silent: false };
  api.checkoutSaleJob.mockImplementation(async ({ placements: [{ telegramPostId }], payment: { idempotencyKey: key } }: Sent) => {
    markAdSaleCheckoutUncertain();
    const deal = deals.get(key) ?? { id: `sale-${deals.size + 1}`, post: telegramPostId };
    deals.set(key, deal);
    if (server.loseAnswer) { server.silent = true; throw new Error("Failed to fetch"); }
    if (telegramPostId && deal.post !== telegramPostId) throw Object.assign(new Error("server text"), { code: "AD_SALE_SAVED_WITHOUT_THIS_POST" });
    return { sale: { id: deal.id, placements: [] }, job: null };
  });
  api.findCheckoutAttempt.mockImplementation(async (key: string) => {
    if (server.silent) throw new Error("Network Error");
    const deal = deals.get(key);
    return deal ? { recorded: true, saleId: deal.id, placements: [{ channelId: "channel-1", scheduledAt: "2026-06-16T14:00:00.000Z", postReady: false }] } : { recorded: false, saleId: null };
  });
  const client = new QueryClient();
  const { result } = renderHook(() => useAdSaleCheckout(null), { wrapper: ({ children }) =>
    <TestI18nProvider><AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><QueryClientProvider client={client}>{children}</QueryClientProvider></AppearanceProvider></TestI18nProvider> });
  return { server, onSubmit: ((payload, workspaceId) => result.current.submitAdSale(payload, workspaceId)) as Props["onSubmit"] };
}

it("says that the recorded deal has no such post when the answer was lost and the post is gone from it", async () => {
  const { server, onSubmit } = realCheckout();
  const { props } = renderSale({ onSubmit, savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], postMode: "individual", networkPricingMode: "total", networkTotalPrice: "100",
    placements: [{ ...savedPlacement("channel-1", "a-24"), telegramPostId: "post-1" }] }) });
  await openSaved(); await toPost("100");
  await next();
  server.loseAnswer = true;
  await next("Record the sale");
  await alertSays("The server did not answer");
  Object.assign(server, { loseAnswer: false, silent: false });
  for (const deal of server.deals.values()) deal.post = null;
  for (let press = 0; press < 2; press++) {
    await next("Try again");
    await alertSays("The deal is already saved without this post. Open it and add the post.");
    await waitFor(() => expect(button("Try again")).toBeEnabled());
  }
  expect(screen.getByRole("link", { name: "Open the deal" })).toHaveAttribute("href", "/ad-sales/sales?saleId=sale-1");
  // The form is still there with its answers, and there is one deal.
  expect(props.onClose).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
  expect(screen.getByText("@newclient")).toBeVisible();
  expect(api.checkoutSaleJob).toHaveBeenCalledTimes(3);
  expect(server.deals.size).toBe(1);
});

it.each([["the same answers", "100"], ["other answers", "150"]])("records one deal for a draft open in two tabs, with %s in the second", async (_, sum) => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [ad("2026-06-15T14:00")] });
  const server = saleServer(), first = renderSale({ initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next(); await timesKnown();
  await waitFor(() => expect(chosen()).toEqual(["Today", "14:00", "1/24"]));
  first.unmount();
  const name = Object.keys(localStorage).find(item => item.startsWith("telegram-ad-sales:draft"))!, draft = localStorage.getItem(name)!;
  const tab = async (value: string) => {
    // Each tab has a session of its own and the draft it opened.
    sessionStorage.clear(); localStorage.setItem(name, draft);
    const view = renderSale({ onSubmit: server.onSubmit });
    fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
    await question("When and for how long?"); await timesKnown();
    await next();
    await waitFor(() => expect(amount()).toBeEnabled());
    fireEvent.change(amount(), { target: { value } });
    await next(); await next();
    await next("Record the sale");
    return view;
  };
  const one = await tab("100");
  await waitFor(() => expect(one.props.onClose).toHaveBeenCalled());
  one.unmount();
  const two = await tab(sum);
  if (sum === "100") await waitFor(() => expect(two.props.onClose).toHaveBeenCalled());
  else await alertSays("already recorded with the earlier answers");
  expect(server.paid()).toEqual([100]);
});

const pickOnFirstStep = async (field: string, option: string) => {
  fireEvent.click(button("Step 1"));
  vi.advanceTimersByTime(400);
  fireEvent.click(button(field));
  fireEvent.click(await screen.findByRole("option", { name: name => name.endsWith(option) }));
  await waitFor(() => expect(button(field)).toHaveTextContent(option));
  await next(); await next(); await timesKnown();
};
it.each([["the seller", "First ad", () => pickOnFirstStep("Sold by", "Not assigned"), { assignedMemberId: null }],
  ["the origin", "First ad", () => pickOnFirstStep("Origin", "telega.io"), { origin: "TELEGA_IO" }],
  ["the post", "Edited ad", async () => {}, { placements: [{ managedPostDraft: { text: "Edited ad" } }] }]])(
  "keeps %s changed here when another device has recorded the draft, and records it only as a new sale", async (_, text, change, expected) => {
    schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [{ ...ad("2026-06-16T14:00"), adSold: true }, ad("2026-06-16T18:10")] });
    // Another device recorded the deal; the server does not compare the seller, the origin and the post.
    const server = saleServer(), sent = { paymentAmount: 100, placements: [{ channelId: "channel-1", scheduledAt: "2026-06-16T14:00:00.000Z" }] } as never, onDeleteSavedDraft = vi.fn();
    server.deals.set("draft-device-1", { id: "sale-1", sent, postReady: true });
    const { props } = renderSale({ onSubmit: server.onSubmit, onDeleteSavedDraft, savedDrafts: savedSale({ checkoutKey: "draft-device-1", assignedMemberId: "member-1", selectedChannelIds: ["channel-1"], networkPricingMode: "total", networkTotalPrice: "100",
      placements: [savedPlacement("channel-1", "a-24", text)] }) });
    await openSaved(); await timesKnown();
    await change();
    await next();
    await priced("100");
    await next(); await next();
    await next("Record the sale");
    await alertSays("already recorded with the earlier answers");
    expect(screen.getByRole("link", { name: "Open the deal" })).toHaveAttribute("href", "/ad-sales/sales?saleId=sale-1");
    expect(server.onSubmit).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(onDeleteSavedDraft).not.toHaveBeenCalled();
    fireEvent.click(button("Record as a new one"));
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem("telegram-ad-sales:draft:workspace-1") ?? "{}");
      expect(saved.drafts?.[0]?.form.checkoutKey).toBeTruthy();
      expect(saved.drafts[0].form.checkoutKey).not.toBe("draft-device-1");
    });
    await next("Record the sale");
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    expect(server.onSubmit.mock.calls[0][0]).toMatchObject(expected);
    expect(server.deals.size).toBe(2);
  });

it("sends a copy of a draft saved on another device under its key, also weeks later", async () => {
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [ad("2026-07-20T14:00")] });
  const server = saleServer(), first = renderSale({ savedDrafts: savedSale({ checkoutKey: "draft-device-1", selectedChannelIds: ["channel-1"], networkPricingMode: "total", networkTotalPrice: "100",
    placements: [{ ...savedPlacement("channel-1", "a-24"), date: "2026-07-20" }], placementDates: ["2026-07-20"], placementDateRange: { from: "2026-07-20", to: "2026-07-20" } }) });
  await openSaved(); await timesKnown();
  first.unmount();
  vi.setSystemTime(new Date("2026-07-05T10:00:00.000Z"));
  sessionStorage.clear();
  renderSale({ onSubmit: server.onSubmit });
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  await question("When and for how long?"); await timesKnown();
  await next();
  await priced("100");
  await next(); await next();
  await next("Record the sale");
  await waitFor(() => expect([...server.deals.keys()]).toEqual(["draft-device-1"]));
});

it.each(["asked at once", "asked when the window opens again"])("does not take the earlier answers for the changed ones when the first request got through late, %s", async when => {
  const server = saleServer(), first = await toRecord(server);
  server.link = "late";
  await next("Record the sale");
  await screen.findByRole("alert");
  await changeAmount("500");
  server.onSubmit.mockImplementationOnce(async sent => {
    const { key } = markAdSaleCheckoutUncertain();
    server.link = "ok";
    server.late!();
    expect(() => server.record(key, sent)).toThrow("Key used");
    if (when !== "asked at once") server.link = "silent";
    throw new Error("Failed to fetch");
  });
  await next("Try again");
  if (when !== "asked at once") {
    await alertSays("The server did not answer");
    first.unmount();
    server.link = "ok";
    renderSale();
    // The draft with the changed answers is still there.
    fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("already recorded with the earlier answers");
  } else {
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("already recorded with the earlier answers"));
    expect(first.props.onClose).not.toHaveBeenCalled();
  }
  expect(server.paid()).toEqual([400]);
});

it("shows every earlier deal that got through, not only the last one", async () => {
  for (const id of ["one", "two"]) saveAdSaleAttempt({ key: `draft-${id}`, draftIds: [id], sent: "x", at: Date.now() }, "workspace-1");
  api.findCheckoutAttempt.mockImplementation(async (key: string) => ({ recorded: true, saleId: key.slice(6), placements: [] }));
  renderSale();
  await waitFor(() => expect(screen.getAllByRole("link", { name: "Open the deal" })).toHaveLength(2));
});

it.each([["typed equal to the price list", "400", "400"], ["erased", "", ""], ["not typed", undefined, "600"]])("a total %s comes back from a draft as it was when the price list changes", async (_, typed, expected) => {
  const first = await toPrice({ "a-24": "100", "b-24": "300" });
  await priced("400");
  if (typed !== undefined) { fireEvent.change(amount(), { target: { value: "1" } }); fireEvent.change(amount(), { target: { value: typed } }); }
  first.unmount();
  const quotes = (requests: { requestId: string }[]) => Promise.resolve({ items: requests.map(({ requestId }) => ({ requestId, quote: { expectedViews: 100, targetCpm: "100", recommendedPrice: "300", minimumPrice: "0", warnings: [] } })) });
  renderSale({ onRequestQuotePreview: quotes as never });
  fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
  fireEvent.change(await screen.findByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next(); await next("Next: 2 channels"); await timesKnown();
  await next();
  await priced(expected);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(amount()).toHaveValue(expected);
});

it("sends the price and the account again after «Free» was switched on and off", async () => {
  const { props } = await toPrice({ "a-24": "100", "b-24": "300" });
  await priced("400");
  fireEvent.change(amount(), { target: { value: "380" } });
  fireEvent.click(screen.getByRole("switch", { name: "Free" }));
  fireEvent.click(screen.getByRole("switch", { name: "Free" }));
  await waitFor(() => expect(amount()).toBeEnabled());
  expect(amount()).toHaveValue("380");
  await next(); await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ financeSkipped: false, accountId: "account-1", paymentAmount: 380, paymentCurrency: "UAH",
    priceAllocation: { totalAmount: 380 }, placements: [{ agreedPrice: 95 }, { agreedPrice: 285 }] });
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
  await priced("100");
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
  ["the same day", "2026-06-15T18:10", "Today"],
  ["the next day", "2026-06-16T18:10", expect.stringMatching(/16/)],
])("never shows a sold suggestion with the warning when the next slot is on %s", async (_, nextSlot, day) => {
  schedule.occurrencesByChannels.mockResolvedValue(today("14:00", "18:10"));
  const { props } = renderSale({ initialChannelId: "channel-1" });
  await toReview();
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [sold("14:00"), ad(nextSlot)] });
  const states: string[][] = [];
  const observer = new MutationObserver(() => {
    if (screen.queryByRole("alert")?.textContent?.includes("The suggested time has passed or was taken")) states.push(chosen());
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  try {
    await next("Record the sale");
    await question("When and for how long?");
    expect(screen.getByRole("alert")).toHaveTextContent("The suggested time has passed or was taken");
    await waitFor(() => expect(chosen()).toEqual([day, "18:10", "1/24"]));
    expect(states.length).toBeGreaterThan(0);
    expect(states.every(state => state[1] !== "14:00")).toBe(true);
    expect(props.onSubmit).not.toHaveBeenCalled();
  } finally {
    observer.disconnect();
  }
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

it("opens the placements on the one that has to be corrected", async () => {
  const user = userEvent.setup();
  renderSale({ initialChannelId: "channel-1" });
  const fold = () => screen.getByText(/Set up each placement/).closest("details")!;
  await user.click(button("Leads"));
  await next(); await question("When and for how long?"); await timesKnown();
  const time = screen.getByRole("textbox", { name: /Time: City/ });
  fireEvent.change(time, { target: { value: "25:" } });
  expect(fold().open).toBe(false);
  await next();
  expect(fold().open).toBe(true);
  expect(time).toBeInvalid();
  fireEvent.change(time, { target: { value: "19:00" } });
  await next("Back"); await next("Back"); await user.click(button("Regular"));
  await next(); await next();
  await question("How much is it?");
  const price = await screen.findByRole("textbox", { name: /Amount: City/ });
  await waitFor(() => expect(price).toHaveValue("100"));
  await priced();
  fireEvent.change(price, { target: { value: "0" } });
  expect(fold().open).toBe(false);
  await next();
  expect(fold().open).toBe(true);
  expect(price).toBeInvalid();
  expect(price).toHaveAccessibleDescription(screen.getAllByRole("alert").at(-1)!.textContent!);
});

it("keeps a day chosen by hand in a draft, and moves on only from a suggested one", async () => {
  schedule.occurrencesByChannels.mockResolvedValue(today("14:00"));
  const reopen = async (slots: ReturnType<typeof ad>[]) => {
    schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": slots });
    renderSale();
    fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
    await question("When and for how long?");
    await timesKnown();
  };
  const first = renderSale({ initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await waitFor(() => expect(chosen()).toEqual(["Today", "14:00", "1/24"]));
  // Off and on again: now today is a choice.
  fireEvent.click(button("Today")); fireEvent.click(button("Today"));
  await waitFor(() => expect(chosen()).toEqual(["Today", "14:00", "1/24"]));
  first.unmount();
  await reopen([sold("14:00"), ad("2026-06-16T18:10")]);
  expect(chosen()).toEqual(["Today", "Own time", "1/24"]);
  cleanup(); localStorage.clear(); localStorage.setItem("selected-workspace-id", "workspace-1");

  // A suggested day further away is not a choice either.
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": [ad("2026-06-16T18:10")] });
  const second = renderSale({ initialChannelId: "channel-1" });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next();
  await waitFor(() => expect(chosen()).toEqual([expect.stringMatching(/16/), "18:10", "1/24"]));
  second.unmount();
  await reopen([ad("2026-06-17T20:00")]);
  await waitFor(() => expect(chosen()).toEqual([expect.stringMatching(/17/), "20:00", "1/24"]));
});

/** A leads deal of two channels at 20:00 today, City with the common link and News with its own. */
const withOwnLink = async (more: Partial<Props> = {}, form: object = {}) => {
  api.listAdvertiserLinks.mockResolvedValue([{ id: "a", channelName: "Cooking", url: "t.me/a" }, { id: "b", channelName: "Travel", url: "t.me/b" }]);
  const placed = (channelId: string, productId: string) => ({ ...savedPlacement(channelId, productId), date: "2026-06-15", time: "20:00", key: `placement:${channelId}:2026-06-15`, autoTime: null });
  const view = renderSale({ ...more, savedDrafts: savedSale({ leads: true, leadPrice: "50", leadCount: "20", leadCurrency: "UAH", selectedAdvertiserId: "older", postMode: "none",
    clientLink: { advertiserId: "older", linkId: "a", label: "Cooking", own: { "placement:channel-2:2026-06-15": "b" } },
    selectedChannelIds: ["channel-1", "channel-2"], placementDates: ["2026-06-15"], placementDateRange: { from: "2026-06-15", to: "2026-06-15" },
    placements: [placed("channel-1", "a-24"), placed("channel-2", "b-24")], ...form }) });
  await openSaved(); await timesKnown();
  return view;
};
const sendLeads = async () => {
  if (!screen.queryByRole("textbox", { name: "Own time" })) fireEvent.click(button("Own time"));
  fireEvent.change(screen.getByRole("textbox", { name: "Own time" }), { target: { value: "20:00" } });
  await next(); await question("How much per lead?");
  await next(); await question("Where is the post?");
  await next(); await question("Review");
  await next("Record the sale");
};

it("uses current placement links, ignoring stale overrides and an unused default", async () => {
  api.listAdvertiserChannels.mockResolvedValue([
    { id: "a-channel", leadUnitPrice: "10", leadCurrency: "UAH", links: [{ id: "a" }] },
    { id: "b-channel", leadUnitPrice: "20", leadCurrency: "UAH", links: [{ id: "b" }] },
  ]);
  await withOwnLink({}, { leadPrice: "", leadCurrency: "", clientLink: { advertiserId: "older", linkId: "a", label: "Cooking", own: {
    "placement:channel-1:2026-06-15": "b", "placement:channel-2:2026-06-15": "b", "removed-placement": "a",
  } } });
  await next(); await question("How much per lead?");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("20"));
});
const linksSent = (props: Props) => vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => [item.scheduledAt.slice(0, 10), item.advertiserLinkId]);

it("keeps a publication's own link of the client when the window itself moves the day of a leads deal", async () => {
  const slots = [ad("2026-06-16T18:10")];
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": slots, "channel-2": slots });
  const placed = (channelId: string, productId: string) => ({ ...savedPlacement(channelId, productId), date: "2026-06-15",
    key: `placement:${channelId}:2026-06-15`, autoTime: { time: "14:00", free: true, channels: 2 } });
  api.listAdvertiserLinks.mockResolvedValue([{ id: "a", channelName: "Cooking", url: "t.me/a" }, { id: "b", channelName: "Travel", url: "t.me/b" }]);
  const { props } = renderSale({ savedDrafts: savedSale({ leads: true, leadPrice: "50", leadCount: "20", leadCurrency: "UAH", selectedAdvertiserId: "older", postMode: "none",
    clientLink: { advertiserId: "older", linkId: "a", label: "Cooking", own: { "placement:channel-2:2026-06-15": "b" } }, dayChosen: false,
    selectedChannelIds: ["channel-1", "channel-2"], placementDates: ["2026-06-15"], placementDateRange: { from: "2026-06-15", to: "2026-06-15" },
    placements: [placed("channel-1", "a-24"), placed("channel-2", "b-24")] }) });
  await openSaved(); await timesKnown();
  await next(); await question("How much per lead?");
  expect(screen.queryByRole("radio", { name: /Cooking/ })).toBeNull();
  await next(); await question("Where is the post?");
  await next(); await question("Review");
  expect(screen.getByText("Cooking · own links: 1")).toBeInTheDocument();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => [item.scheduledAt, item.advertiserLinkId]))
    .toEqual([["2026-06-16T18:10:00.000Z", "a"], ["2026-06-16T18:10:00.000Z", "b"]]);
});

it.each([["the new day is added first", ["Tue 16", "Today"], ["Today", "Tue 16"]], ["the old day is taken off first", ["Today", "Tue 16"], ["Tue 16", "Today"]]])(
  "takes a publication's own link along when its day is changed by hand and back: %s", async (_, there, back) => {
    const { props } = await withOwnLink();
    for (const day of there) fireEvent.click(button(day));
    await sendLeads();
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    expect(linksSent(props)).toEqual([["2026-06-16", "a"], ["2026-06-16", "b"]]);
    cleanup(); localStorage.clear(); localStorage.setItem("selected-workspace-id", "workspace-1");
    const again = await withOwnLink();
    for (const day of [...there, ...back]) fireEvent.click(button(day));
    await sendLeads();
    await waitFor(() => expect(again.props.onSubmit).toHaveBeenCalledOnce());
    expect(linksSent(again.props)).toEqual([["2026-06-15", "a"], ["2026-06-15", "b"]]);
  });

it.each(["browser", "workspace"])("keeps a link that waits for a day in a draft of the %s: opening it changes nothing, and the next day gets the link", async kept => {
  const key = "telegram-ad-sales:draft:workspace-1", local = () => localStorage.getItem(key), onSaveDraft = vi.fn().mockResolvedValue("draft-1");
  const settle = () => act(async () => { vi.advanceTimersByTime(1_000); await new Promise(resolve => setTimeout(resolve, 600)); });
  const first = await withOwnLink({ onSaveDraft });
  fireEvent.click(button("Today"));
  await waitFor(() => expect(local()).toContain('"placementDates":[]'));
  let again: Partial<Props> = {};
  if (kept === "workspace") {
    fireEvent.click(button("Cancel"));
    fireEvent.click(await screen.findByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalled());
    again = { savedDrafts: savedSale(JSON.parse(JSON.stringify(onSaveDraft.mock.calls[0][0]))) };
  }
  first.unmount();
  const before = local(), form = () => JSON.parse(local() ?? "{}").drafts?.map((draft: { form: object }) => draft.form), forms = form();
  const { props } = renderSale(again);
  if (kept === "workspace") await openSaved();
  else { fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ })); await question("When and for how long?"); }
  await timesKnown(); await settle();
  if (kept === "workspace") expect(local()).toBe(before); else expect(form()).toEqual(forms);
  fireEvent.click(button("Tue 16"));
  await sendLeads();
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(linksSent(props)).toEqual([["2026-06-16", "a"], ["2026-06-16", "b"]]);
});

it("forgets a publication's own link when its channel is taken off and added again", async () => {
  const { props } = await withOwnLink();
  await next("Back"); await question("In which channels?");
  const news = () => screen.findByRole("checkbox", { name: /News/ });
  fireEvent.click(await news()); fireEvent.click(await news());
  await next("Next: 2 channels"); await question("When and for how long?");
  await sendLeads();
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(linksSent(props).map(([, link]) => link)).toEqual(["a", "a"]);
});

it("takes the posts and the prices along when the last slot of the day passes in the open window", async () => {
  vi.setSystemTime(new Date("2026-06-15T13:59:58.000Z"));
  const slots = [ad("2026-06-15T14:00"), ad("2026-06-16T18:10")];
  schedule.occurrencesByChannels.mockResolvedValue({ "channel-1": slots, "channel-2": slots });
  const placed = (channelId: string, productId: string, text: string) => ({ ...savedPlacement(channelId, productId, text), date: "2026-06-15",
    key: `placement:${channelId}:2026-06-15`, autoTime: { time: "14:00", free: true, channels: 2 } });
  const { props } = renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1", "channel-2"], postMode: "individual", networkPricingMode: "total", networkTotalPrice: "400", dayChosen: false,
    placementDates: ["2026-06-15"], placementDateRange: { from: "2026-06-15", to: "2026-06-15" },
    placements: [placed("channel-1", "a-24", "First ad"), placed("channel-2", "b-24", "Second ad")] }) });
  await openSaved();
  await waitFor(() => expect(chosen()).toEqual(["Today", "14:00", "1/24"]));
  await next();
  await priced("400");
  const price = (name: string, date: string) => screen.getByRole("textbox", { name: `Amount: ${name}, ${date}` });
  fireEvent.change(price("City", "2026-06-15"), { target: { value: "77" } });
  fireEvent.change(price("News", "2026-06-15"), { target: { value: "210" } });
  vi.setSystemTime(new Date("2026-06-15T14:00:01.000Z"));
  await waitFor(() => expect(price("City", "2026-06-16")).toHaveValue("77"));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Amount" })).toBeEnabled());
  expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("287.00");
  await next(); await next();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => [item.scheduledAt, item.agreedPrice, item.managedPostDraft?.text]))
    .toEqual([["2026-06-16T18:10:00.000Z", 77, "First ad"], ["2026-06-16T18:10:00.000Z", 210, "Second ad"]]);
});

it.each(["fails", "is silent", "answers too late"])("does not record the sale nor hold the button when the last check of the time %s", async how => {
  schedule.occurrencesByChannels.mockResolvedValue(today("14:00"));
  const { props } = renderSale({ initialChannelId: "channel-1" });
  await toReview();
  const real = window.setTimeout;
  // The ten seconds of waiting are over at once.
  const wait = vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) => real(run, ms === 10_000 ? 50 : ms)) as never);
  if (how === "fails") schedule.occurrencesByChannels.mockRejectedValue(new Error("Network Error"));
  let answer: (value: unknown) => void = () => undefined;
  if (how !== "fails") schedule.occurrencesByChannels.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  await next("Record the sale");
  await alertSays("Could not check whether the time is still free");
  expect(screen.getByRole("heading", { name: "Review" })).toBeVisible();
  expect(props.onSubmit).not.toHaveBeenCalled();
  wait.mockRestore();
  if (how === "answers too late") {
    // Sold meanwhile, but the check is over: the suggested day and time stay as they are.
    await act(async () => { answer({ "channel-1": [sold("14:00"), ad("2026-06-16T18:10")] }); await new Promise(resolve => real(resolve, 50)); });
    expect(screen.getByText("Today 14:00 · 1/24")).toBeVisible();
  }
  schedule.occurrencesByChannels.mockResolvedValue(today("14:00"));
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
});

it("marks the empty client of a sale in someone else's channel", async () => {
  renderSale();
  await sellExternal(userEvent.setup());
  await next();
  expect(screen.getByRole("textbox", { name: /Client/ })).toHaveAccessibleDescription(screen.getByRole("alert").textContent!);
});

it("checks the time and records the sale once for two presses", async () => {
  schedule.occurrencesByChannels.mockResolvedValue(today("14:00"));
  const { props } = renderSale({ initialChannelId: "channel-1" });
  await toReview();
  let answer: (value: unknown) => void = () => undefined;
  schedule.occurrencesByChannels.mockClear().mockReturnValue(new Promise(resolve => { answer = resolve; }));
  await next("Record the sale");
  fireEvent.click(button(/Record the sale/));
  await waitFor(() => expect(schedule.occurrencesByChannels).toHaveBeenCalled());
  answer(today("14:00"));
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalled());
  expect(props.onSubmit).toHaveBeenCalledOnce();
  expect(schedule.occurrencesByChannels).toHaveBeenCalledOnce();
});

it("keeps the prices of single placements from a draft", async () => {
  const { props } = renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1", "channel-2"], networkPricingMode: "per-placement",
    placements: [["channel-1", "a-24", "77"], ["channel-2", "b-24", "210"]].map(([channelId, productId, agreedPrice]) => ({ ...savedPlacement(channelId, productId), agreedPrice, agreedPriceManuallyEdited: true })) }) });
  await openSaved();
  await next();
  await waitFor(() => expect(amount()).toBeEnabled());
  expect(amount()).toHaveValue("287.00");
  await next(); await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements.map(item => item.agreedPrice)).toEqual([77, 210]);
});

it.each([["typed", "200", true, [80, 120]], ["of the price list", "250", false, [100, 150]]])("keeps every placement of a draft restored over an open slot, with a total %s", async (_, networkTotalPrice, priceTyped, prices) => {
  const placement = (date: string, time: string, productId: string, price: number) => ({ ...savedPlacement("channel-1", productId), key: `placement:channel-1:${date}`, date, time,
    agreedPrice: String(price), agreedPriceManuallyEdited: true });
  const { props } = renderSale({ ...slot, savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], postMode: "none", networkPricingMode: "total", networkTotalPrice, priceTyped,
    placementDates: ["2026-06-16", "2026-06-17"], placementDateRange: { from: "2026-06-16", to: "2026-06-17" },
    placements: [placement("2026-06-16", "15:10", "a-24", prices[0]), placement("2026-06-17", "19:20", "a-48", prices[1])] }) });
  // The slot has already put its own placement into the window.
  await waitFor(() => expect(button("Sold by")).toHaveTextContent("Sam"));
  await openSaved();
  await next();
  await priced(networkTotalPrice);
  await next(); await next(); await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const sent = vi.mocked(props.onSubmit).mock.calls[0][0];
  expect(sent.paymentAmount).toBe(Number(networkTotalPrice));
  expect(sent.placements.map(item => [item.scheduledAt, item.productId, item.agreedPrice, item.managedPostDraft])).toEqual([
    ["2026-06-16T15:10:00.000Z", "a-24", prices[0], null], ["2026-06-17T19:20:00.000Z", "a-48", prices[1], null]]);
});

// #9888: «Бесплатно» and «Оплата будет позже».
const paySwitch = (name: "Free" | "Paid later") => screen.getByRole("switch", { name });
const expected = () => screen.getByRole("button", { name: "Account the money will come to" });

it("shows «Free» and «Paid later» with their icons, and never both switched on", async () => {
  await toPrice({ "a-24": "100", "b-24": "300" });
  for (const name of ["Free", "Paid later"] as const) expect(paySwitch(name).querySelector("svg")).not.toBeNull();
  fireEvent.click(paySwitch("Paid later"));
  expect(paySwitch("Paid later")).toBeChecked();
  fireEvent.click(paySwitch("Free"));
  expect(paySwitch("Free")).toBeChecked();
  expect(paySwitch("Paid later")).not.toBeChecked();
  fireEvent.click(paySwitch("Paid later"));
  expect(paySwitch("Free")).not.toBeChecked();
  expect(amount()).toBeVisible();
});

it("records a sale paid later at its price, with no payment time and no account", async () => {
  const user = userEvent.setup(), { props } = await toPrice({ "a-24": "100", "b-24": "300" });
  await waitFor(() => expect(amount()).toHaveValue("400"));
  expect(screen.getByText(/^Paid:/)).toBeInTheDocument();
  fireEvent.click(paySwitch("Paid later"));
  // The money has not come yet: there is nothing to say about when it did.
  expect(screen.queryByText(/^Paid:/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Account" })).toBeNull();
  await user.click(expected());
  await user.click(await screen.findByRole("option", { name: "Not chosen" }));
  // It is not a free deal: the amount is still asked for.
  fireEvent.change(amount(), { target: { value: "" } });
  await next();
  expect(screen.getByRole("alert")).toBeVisible();
  fireEvent.change(amount(), { target: { value: "380" } });
  await next(); await next();
  await question("Review");
  expect(screen.getByText("Payment", { selector: "div > span" }).parentElement).toHaveTextContent("Paymentlater");
  expect(screen.queryByText("Paid")).toBeNull();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const sent = vi.mocked(props.onSubmit).mock.calls[0][0];
  expect(sent).toMatchObject({ financeSkipped: false, paymentLater: true, paymentAmount: 380, paymentCurrency: "UAH",
    priceAllocation: { totalAmount: 380 }, placements: [{ agreedPrice: 95 }, { agreedPrice: 285 }] });
  expect(sent.accountId).toBeUndefined();
  expect(sent.paymentPaidAt).toBeUndefined();
});

it("sends the account the money is expected on, and shows it in the review", async () => {
  const user = userEvent.setup(), { props } = await toPrice({ "a-24": "100", "b-24": "300" });
  await waitFor(() => expect(amount()).toHaveValue("400"));
  fireEvent.click(paySwitch("Paid later"));
  await user.click(expected());
  await user.click(await screen.findByRole("option", { name: /Cash/ }));
  await next(); await next();
  await question("Review");
  expect(screen.getByText("Account").parentElement).toHaveTextContent("Cash");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ paymentLater: true, accountId: "account-2", paymentAmount: 400 });
});

it("keeps both switches and an empty account in a draft, and opens an older draft as a paid sale", async () => {
  const placements = [savedPlacement("channel-1", "a-24")], onSaveDraft = vi.fn().mockResolvedValue("draft-2");
  const later = renderSale({ onSaveDraft, savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], placements, paymentLater: true, accountId: "" }) });
  await openSaved();
  await next();
  await waitFor(() => expect(amount()).toBeEnabled());
  expect(paySwitch("Paid later")).toBeChecked();
  expect(paySwitch("Free")).not.toBeChecked();
  expect(expected()).toHaveTextContent("Not chosen");
  fireEvent.click(button("Cancel"));
  fireEvent.click(await screen.findByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(onSaveDraft).toHaveBeenCalled());
  expect(onSaveDraft.mock.calls[0][0]).toMatchObject({ paymentLater: true, financeSkipped: false, accountId: "" });
  later.unmount();
  localStorage.removeItem("telegram-ad-sales:draft:workspace-1");

  renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], placements }) });
  await openSaved();
  await next();
  await waitFor(() => expect(amount()).toBeEnabled());
  expect(paySwitch("Paid later")).not.toBeChecked();
  expect(paySwitch("Free")).not.toBeChecked();
  expect(button("Account")).toHaveTextContent("Main");
  expect(screen.getByText(/^Paid:/)).toBeInTheDocument();
});

it("restores the placement payment choice after a leads draft", async () => {
  const user = userEvent.setup();
  renderSale({ savedDrafts: savedSale({ leads: true, financeSkipped: false, paymentLater: true, placementPaymentLater: true,
    leadPrice: "5", leadCurrency: "UAH", selectedChannelIds: ["channel-1"], placements: [savedPlacement("channel-1", "a-24")] }) });
  await openSaved();
  await next(); await question("How much per lead?");
  expect(paySwitch("Paid later")).toBeChecked();
  await user.click(button("Back")); await question("When and for how long?");
  await user.click(button("Back")); await question("In which channels?");
  await user.click(button("Back")); await question("Who bought it?");
  await user.click(button("Regular"));
  await next(); await question("In which channels?");
  await next(); await question("When and for how long?");
  await next(); await question("How much is it?");
  expect(paySwitch("Paid later")).toBeChecked();
});

it("does not let the classic window send a sale as paid later", async () => {
  api.availability.mockResolvedValue({ slots: [] });
  schedule.occurrencesByChannels.mockResolvedValue({});
  localStorage.setItem("telegram-ad-sales:draft:workspace-1", JSON.stringify({ version: 1, drafts: [] }));
  const classic = renderSale({ initialChannelId: "channel-1", initialScheduledAt: "2026-06-16T12:00:00.000Z" }, "classic");
  expect(screen.queryByRole("switch", { name: "Paid later" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Telegram username"), { target: { value: "@newclient" } });
  await waitFor(() => expect(button("Create sale")).toBeEnabled());
  fireEvent.click(button("Create sale"));
  await waitFor(() => expect(classic.props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(classic.props.onSubmit).mock.calls[0][0]).toMatchObject({ financeSkipped: false, accountId: "account-1" });
  expect(vi.mocked(classic.props.onSubmit).mock.calls[0][0].paymentLater).toBeFalsy();
});

it("keeps a draft that is paid later unpaid in the classic window, until the seller says the money came", async () => {
  api.availability.mockResolvedValue({ slots: [] });
  schedule.occurrencesByChannels.mockResolvedValue({});
  const classic = renderSale({ savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], placements: [savedPlacement("channel-1", "a-24")], paymentLater: true, accountId: "account-2" }) }, "classic");
  fireEvent.click(await screen.findByRole("button", { name: /draft|Back/i }));
  fireEvent.click((await screen.findAllByRole("button", { name: /Continue draft/ })).at(-1)!);
  expect(await screen.findByRole("switch", { name: "Financial transaction" })).not.toBeChecked();
  expect(screen.queryByLabelText("Payment date")).toBeNull();
  expect(screen.getByText(/Paid later: no payment is recorded now/)).toBeVisible();
  await waitFor(() => expect(button("Create sale")).toBeEnabled());
  fireEvent.click(button("Create sale"));
  await waitFor(() => expect(classic.props.onSubmit).toHaveBeenCalledOnce());
  const sent = vi.mocked(classic.props.onSubmit).mock.calls[0][0];
  expect(sent).toMatchObject({ financeSkipped: false, paymentLater: true, accountId: "account-2" });
  expect(sent.paymentPaidAt).toBeUndefined();
});

it("sends a sale paid later again exactly as it was after its answer was lost", async () => {
  const keys: string[] = [];
  const onSubmit = vi.fn().mockImplementation(async () => { keys.push(getAdSaleCheckoutAttempt()); throw new Error("Failed to fetch"); });
  await toPrice({ "a-24": "100", "b-24": "300" }, { onSubmit });
  await priced("400");
  fireEvent.click(paySwitch("Paid later"));
  await next(); await next();
  await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
  await next(/Try again|Retry|Record the sale/);
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
  const [first, second] = onSubmit.mock.calls.map(([sent]) => ({ ...sent, rejectReplay: undefined }));
  expect(second).toEqual(first);
  expect(first).toMatchObject({ paymentLater: true, accountId: "account-1" });
  expect(new Set(keys).size).toBe(1);
});

it("lets a member who sees no accounts record a sale paid later, also from a draft that names a hidden one", async () => {
  const placements = [savedPlacement("channel-1", "a-24")];
  const { props } = renderSale({ accounts: [], savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], placements, paymentLater: true, accountId: "hidden", accountCurrency: "UAH" }) });
  await openSaved();
  await next();
  await waitFor(() => expect(amount()).toBeEnabled());
  expect(expected()).toHaveTextContent("Not chosen");
  await next(); await next();
  await question("Review");
  expect(screen.queryByRole("alert")).toBeNull();
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  const sent = vi.mocked(props.onSubmit).mock.calls[0][0];
  expect(sent).toMatchObject({ paymentLater: true, financeSkipped: false });
  expect(sent.accountId).toBeUndefined();
});

// #9888: the list of accounts comes after the window and may lose an account; neither is an answer of the seller.
const cash = (currency: string) => ({ id: "account-2", name: "Cash", currency, isActive: true });
const accountsWith = (currency: string) => [{ id: "account-1", name: "Main", currency: "UAH", isActive: true }, cash(currency)] as never;
/** A sale paid later to «Cash» is recorded, its answer is lost, and the draft is saved. */
async function lostLater(currency: string) {
  const user = userEvent.setup(), server = saleServer(), store = draftStore();
  const view = renderSale({ initialChannelId: "channel-1", accounts: accountsWith(currency), onSubmit: server.onSubmit, onSaveDraft: store.onSaveDraft });
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@newclient" } });
  await next(); await timesKnown(); await next();
  await question("How much is it?");
  await waitFor(() => expect(amount()).toBeEnabled());
  fireEvent.click(paySwitch("Paid later"));
  await user.click(expected());
  await user.click(await screen.findByRole("option", { name: /Cash/ }));
  fireEvent.change(amount(), { target: { value: "120" } });
  await next(); await next();
  server.link = "silent";
  await next("Record the sale");
  await alertSays("The server did not answer");
  await saveOnExit();
  await waitFor(() => expect(view.props.onClose).toHaveBeenCalled());
  server.link = "ok";
  return { user, server, store, view };
}
const laterToReview = async () => {
  await next(); await question("How much is it?");
  await waitFor(() => expect(amount()).toBeEnabled());
  await next(); await next(); await question("Review");
};

it.each([["UAH", "before the accounts load"], ["USD", "before the accounts load"], ["UAH", "after its account was closed"], ["USD", "after its account was closed"]])(
  "finds the recorded sale paid later to an account in %s when it is sent again %s", async (currency, when) => {
    const { server, store, view } = await lostLater(currency);
    let load: (list: never) => void = () => undefined;
    const coming = new Promise<never>(resolve => { load = resolve; });
    const early = when.startsWith("before"), closed = [{ id: "account-1", name: "Main", currency: "UAH", isActive: true }] as never;
    const again = await openAgain("after a reload", view, { savedDrafts: store.rows(),
      ...(early ? { accounts: [], onLoadAccounts: () => coming } : { accounts: closed, onLoadAccounts: async () => closed }) });
    await laterToReview();
    await next("Record the sale");
    if (early) await act(async () => load(accountsWith(currency)));
    await waitFor(() => expect(again.props.onClose).toHaveBeenCalled());
    expect(screen.queryByText(/other answers/)).toBeNull();
    expect(server.deals.size).toBe(1);
    const [first, second] = server.onSubmit.mock.calls.map(([sent]) => sent);
    expect(second).toEqual({ ...first, rejectReplay: undefined, accountId: early ? "account-2" : undefined });
    expect(second.paymentCurrency).toBe(currency);
  });

it("still takes another account of a sale paid later for a changed answer", async () => {
  const { user, server, store, view } = await lostLater("UAH");
  await openAgain("after a reload", view, { savedDrafts: store.rows() });
  await next(); await question("How much is it?");
  await user.click(expected());
  await user.click(await screen.findByRole("option", { name: /Main/ }));
  await next(); await next(); await next("Record the sale");
  await screen.findByRole("link", { name: "Open the deal" });
  expect(server.onSubmit).toHaveBeenCalledOnce();
});

it.each([["comes", "account-2"], ["is refused", undefined]])("waits with the first sending of a sale paid later until the list of accounts %s", async (how, accountId) => {
  let load: (list: never) => void = () => undefined;
  const onLoadAccounts = vi.fn(() => new Promise<never>(resolve => { load = resolve; }));
  const { props } = renderSale({ accounts: [], onLoadAccounts, savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], placements: [savedPlacement("channel-1", "a-24")], paymentLater: true, accountId: "account-2", accountCurrency: "UAH" }) });
  await openSaved(); await laterToReview();
  await next("Record the sale");
  await waitFor(() => expect(onLoadAccounts).toHaveBeenCalledOnce());
  expect(props.onSubmit).not.toHaveBeenCalled();
  await act(async () => load((how === "comes" ? accountsWith("UAH") : []) as never));
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ paymentLater: true, paymentCurrency: "UAH" });
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].accountId).toBe(accountId);
});

// Attempts that wait in the browsers were written by an earlier version: the same sale must still be known by them.
it.each([["paid", "866:1cn44s2ibnp"], ["free", "706:23b1t4goc84"]])("knows a %s sale that was sent before the expected account appeared", async (kind, sent) => {
  await toPrice({ "a-24": "100", "b-24": "300" }, { onSubmit: vi.fn().mockRejectedValue(new Error("Failed to fetch")) });
  await priced("400");
  if (kind === "free") fireEvent.click(paySwitch("Free"));
  await next(); await next(); await next("Record the sale");
  await alertSays("the server has no deal yet");
  expect(JSON.parse(localStorage.getItem("telegram-ad-sale:sent-attempts:workspace-1")!)[0].sent).toBe(sent);
});

// #9888: an older draft does not say in which currency its account is. Its sum must not become the currency of the channels.
const dollars = [{ id: "account-1", name: "Main", currency: "UAH", isActive: true }, cash("USD")] as never;
const olderLater = (more: Partial<Props> = {}) => renderSale({ accounts: [], savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], placements: [savedPlacement("channel-1", "a-24")],
  networkPricingMode: "total", networkTotalPrice: "100", priceTyped: true, paymentLater: true, accountId: "account-2" }), ...more });
const unit = () => amount().parentElement!.textContent;

it("does not record an older draft of a sale paid later until the accounts have told its currency", async () => {
  const view = olderLater({ onLoadAccounts: () => new Promise(() => undefined) });
  await openSaved(); await next(); await question("How much is it?");
  await waitFor(() => expect(amount()).toBeEnabled());
  expect(expected()).toHaveTextContent("Account from the draft");
  expect(screen.getByText(/accounts are still loading/)).toBeVisible();
  expect(unit()).toBe("");
  await next();
  await alertSays("accounts are still loading");
  expect(view.props.onSubmit).not.toHaveBeenCalled();
  view.change({ accounts: dollars });
  await waitFor(() => expect(expected()).toHaveTextContent("Cash"));
  await waitFor(() => expect(amount()).toBeEnabled());
  expect(unit()).toBe("USD");
  expect(amount()).toHaveValue("100");
  await next(); await next(); await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(view.props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(view.props.onSubmit).mock.calls[0][0]).toMatchObject({ accountId: "account-2", paymentCurrency: "USD", paymentAmount: 100 });
});

it.each([["are refused", [], "Not chosen"], ["have lost it", [{ id: "account-1", name: "Main", currency: "UAH", isActive: true }], /Main/]])(
  "lets the seller take the account out of an older draft or choose another one when the accounts %s", async (_, list, choice) => {
    const user = userEvent.setup(), { props } = olderLater({ accounts: list as never, onLoadAccounts: async () => list as never });
    await openSaved(); await next(); await question("How much is it?");
    await waitFor(() => expect(amount()).toBeEnabled());
    expect(await screen.findByText(/account of the draft is not available/)).toBeVisible();
    expect(unit()).toBe("");
    await next();
    await alertSays("account of the draft is not available");
    await user.click(expected());
    await user.click(await screen.findByRole("option", { name: choice }));
    expect(unit()).toBe("грн");
    expect(amount()).toHaveValue("100");
    await next(); await next(); await question("Review");
    expect(screen.getByText("100грн")).toBeVisible();
    await next("Record the sale");
    await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
    expect(vi.mocked(props.onSubmit).mock.calls[0][0]).toMatchObject({ paymentLater: true, paymentCurrency: "UAH", paymentAmount: 100 });
    expect(vi.mocked(props.onSubmit).mock.calls[0][0].accountId).toBe(list.length ? "account-1" : undefined);
  });

it("holds such a draft in the classic window too, and says why", async () => {
  api.availability.mockResolvedValue({ slots: [] });
  schedule.occurrencesByChannels.mockResolvedValue({});
  let refuse = () => undefined as void;
  const user = userEvent.setup(), classic = renderSale({ accounts: [], onLoadAccounts: () => new Promise(resolve => { refuse = () => resolve([]); }),
    savedDrafts: savedSale({ selectedChannelIds: ["channel-1"], placements: [savedPlacement("channel-1", "a-24")], paymentLater: true, accountId: "account-2" }) }, "classic");
  fireEvent.click(await screen.findByRole("button", { name: /draft|Back/i }));
  fireEvent.click((await screen.findAllByRole("button", { name: /Continue draft/ })).at(-1)!);
  expect(await screen.findByText(/accounts are still loading/)).toBeVisible();
  const total = () => screen.getByRole("textbox", { name: "Sale total" });
  await waitFor(() => expect(total()).toBeEnabled());
  expect(total().parentElement).toHaveTextContent(/^$/);
  expect(button("Create sale")).toBeDisabled();
  await act(async () => refuse());
  expect(await screen.findByText(/account of the draft is not available/)).toBeVisible();
  expect(button("Create sale")).toBeDisabled();
  await user.click(screen.getByRole("button", { name: /Account from the draft/ }));
  await user.click(await screen.findByRole("button", { name: "Not chosen" }));
  expect(total().parentElement).toHaveTextContent("грн");
  await waitFor(() => expect(button("Create sale")).toBeEnabled());
  fireEvent.click(button("Create sale"));
  await waitFor(() => expect(classic.props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(classic.props.onSubmit).mock.calls[0][0]).toMatchObject({ paymentLater: true, paymentCurrency: "UAH" });
});

it("does not send a creative's post after the client was changed", async () => {
  const user = userEvent.setup();
  const onSearchAdvertisers = vi.fn(async () => [buyer("latest", "Latest", "2026-06-10"), buyer("older", "Older", "2026-05-01")]);
  const { props } = renderSale({ initialChannelId: "channel-1", onSearchAdvertisers: onSearchAdvertisers as never });
  const client = () => screen.getByRole("textbox", { name: /Client/ });
  fireEvent.change(client(), { target: { value: "@latest" } });
  await waitFor(() => expect(client()).toHaveValue("Latest"));
  await user.click(button("Leads"));
  await next();
  await question("When and for how long?");
  await timesKnown();
  await next();
  await question("How much per lead?");
  fireEvent.change(screen.getByRole("textbox", { name: "Price per lead" }), { target: { value: "5" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Lead count" }), { target: { value: "20" } });
  await next();
  await question("Where is the post?");
  await user.click(screen.getByRole("radio", { name: /Saved creative/ }));
  await waitFor(() => expect(button("Saved creative")).toBeEnabled());
  await user.click(button("Saved creative"));
  await user.click(await screen.findByRole("option", { name: "Best one" }));
  for (let step = 0; step < 6 && !screen.queryByRole("textbox", { name: /Client/ }); step++) await next("Back");
  fireEvent.change(client(), { target: { value: "@older" } });
  await waitFor(() => expect(client()).toHaveValue("Older"));
  await next(); await next(); await next(); await next();
  await question("Where is the post?");
  // The window does not let the post step pass.
  await next();
  // Said at the creative and again under the step.
  await waitFor(() => expect(screen.getAllByRole("alert").map(item => item.textContent)).toEqual([expect.stringContaining("choose the creative again"), expect.stringContaining("choose the creative again")]));
  await question("Where is the post?");
  expect(props.onSubmit).not.toHaveBeenCalled();
});

it("does not leave the post step with a creative that needs a link and has none", async () => {
  const user = userEvent.setup();
  vi.spyOn((await import("@/lib/api")).promosApi, "listPage").mockResolvedValue({ items: [
    { id: "cr2", title: "Template", text: "Join {{invite_link}}", imageUrls: [], buttonRows: [] }] } as never);
  const { props } = renderSale({ initialChannelId: "channel-1" });
  await user.click(button("Leads"));
  await next();
  await question("When and for how long?");
  await timesKnown();
  await next();
  await question("How much per lead?");
  fireEvent.change(screen.getByRole("textbox", { name: "Price per lead" }), { target: { value: "5" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Lead count" }), { target: { value: "20" } });
  await next();
  await question("Where is the post?");
  await user.click(screen.getByRole("radio", { name: /Saved creative/ }));
  await waitFor(() => expect(button("Saved creative")).toBeEnabled());
  await user.click(button("Saved creative"));
  await user.click(await screen.findByRole("option", { name: "Template" }));
  await next();
  expect(screen.getByRole("alert")).toHaveTextContent("still has a place for the link");
  await question("Where is the post?");
  expect(props.onSubmit).not.toHaveBeenCalled();
});

it("records a leads deal with a creative without links only after the client's link is added by hand", async () => {
  const user = userEvent.setup();
  vi.spyOn((await import("@/lib/api")).promosApi, "listPage").mockResolvedValue({ items: [{ id: "bare", title: "Bare", text: "Just text", imageUrls: [], buttonRows: [] }] } as never);
  const { props } = await withOwnLink({}, { postMode: "shared", clientLink: { advertiserId: "older", linkId: "a", label: "Cooking", own: {} } });
  await next(); await question("How much per lead?");
  await next(); await question("Where is the post?");
  await user.click(screen.getByRole("radio", { name: /Saved creative/ }));
  await waitFor(() => expect(button("Saved creative")).toBeEnabled());
  await user.click(button("Saved creative"));
  await user.click(await screen.findByRole("option", { name: "Bare" }));
  await next();
  await question("Where is the post?");
  expect(screen.getAllByRole("alert").at(-1)).toHaveTextContent("does not have the client's link");
  fireEvent.click(button("Edit"));
  fireEvent.change(screen.getByPlaceholderText("Post text"), { target: { value: "Just text https://t.me/a" } });
  await next(); await question("Review");
  await next("Record the sale");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledOnce());
  expect(vi.mocked(props.onSubmit).mock.calls[0][0].placements[0]).toMatchObject({ promoId: "bare", advertiserLinkId: "a", managedPostDraft: { text: "Just text https://t.me/a" } });
});

it("starts a lead deal with the channels of the network marked for lead deals, and takes them back for a sale", async () => {
  const user = userEvent.setup();
  networkOptions.mockResolvedValue([{ id: "network-1", name: "Local", isDefaultForLeads: true, channels: [{ id: "channel-2" }] }]);
  renderSale();
  await user.click(within(await screen.findByRole("region", { name: "Recent buyers" })).getByRole("radio", { name: /Latest/ }));
  await user.click(button("Leads"));
  await next(); await question("In which channels?");
  expect(screen.getByRole("checkbox", { name: /News/ })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: /City/ })).not.toBeChecked();
  await user.click(screen.getByRole("checkbox", { name: /City/ }));
  expect(button("Next: 2 channels")).toBeVisible();
});

it("does not keep the lead-deal channels after switching back to a regular sale", async () => {
  const user = userEvent.setup();
  networkOptions.mockResolvedValue([{ id: "network-1", name: "Local", isDefaultForLeads: true, channels: [{ id: "channel-2" }] }]);
  renderSale();
  await user.click(within(await screen.findByRole("region", { name: "Recent buyers" })).getByRole("radio", { name: /Latest/ }));
  await user.click(button("Leads"));
  await waitFor(() => expect(networkOptions).toHaveBeenCalled());
  await act(async () => {});
  await user.click(button("Regular"));
  await next(); await question("In which channels?");
  expect(screen.getByRole("checkbox", { name: /News/ })).not.toBeChecked();
});

it("selects a known username entered on the leads tab", async () => {
  const onSearchAdvertisers = vi.fn().mockResolvedValue([buyer("regular", "Regular", "2026-06-01")]);
  renderSale({ onSearchAdvertisers });
  fireEvent.click(button("Leads"));
  fireEvent.change(screen.getByRole("textbox", { name: /Client/ }), { target: { value: "@regular" } });
  await waitFor(() => expect(screen.getByRole("textbox", { name: /Client/ })).toHaveValue("Regular"));
  expect(screen.getAllByRole("button", { name: /Regular/ }).some(item => item.getAttribute("aria-pressed") === "true")).toBe(true);
});

it("keeps the first-step channel price after choosing a post link", async () => {
  api.getClientLeadPrice.mockResolvedValueOnce({ leadUnitPrice: "30", leadCurrency: "UAH" });
  api.listAdvertiserChannels.mockResolvedValue([
    { id: "a", leadUnitPrice: "50", leadCurrency: "UAH", links: [{ id: "a-link" }] },
    { id: "b", leadUnitPrice: "80", leadCurrency: "UAH", links: [{ id: "b-link" }] },
  ]);
  api.listAdvertiserLinks.mockResolvedValue([{ id: "b-link", channelName: "Destination", url: "t.me/+new" }]);
  renderSale({ ...withBot, savedDrafts: savedSale({ leads: true, leadPrice: "", leadCount: "20", selectedAdvertiserId: "older", selectedChannelIds: ["channel-1"],
    clientLink: { advertiserId: "older", channelId: "a", linkId: "a-link", label: "First", own: {} },
    postMode: "shared", placements: [savedPlacement("channel-1", "a-24", "Join https://t.me/+own")] }) });
  await openSaved(); await next(); await question("How much per lead?");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("50"));
  await next(); await question("Where is the post?");
  fireEvent.click(await screen.findByText("Destination"));
  fireEvent.click(await screen.findByRole("radio", { name: /new/ }));
  await next("Back"); await question("How much per lead?");
  expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("50");
});
