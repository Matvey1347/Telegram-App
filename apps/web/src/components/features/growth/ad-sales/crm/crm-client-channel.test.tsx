import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TelegramAdvertiserChannel, TelegramAdvertiserLink } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { CrmClientLinks } from "./crm-client-links";
import { ClientLeadPrice } from "./crm-client-channel-price";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

const api = vi.hoisted(() => ({
  listAdvertiserLinks: vi.fn(),
  createAdvertiserLink: vi.fn(),
  updateAdvertiserLink: vi.fn(),
  restoreAdvertiserLink: vi.fn(),
  listAdvertiserChannels: vi.fn(),
  createAdvertiserChannel: vi.fn(),
  renameAdvertiserChannel: vi.fn(),
  setAdvertiserChannelLeadPrice: vi.fn(),
  setAdvertiserChannelPromoType: vi.fn(),
  archiveAdvertiserChannel: vi.fn(),
  restoreAdvertiserChannel: vi.fn(),
  deleteAdvertiserChannel: vi.fn(),
  deleteAdvertiserLink: vi.fn(),
  listAdvertiserChannelPages: vi.fn(),
  listRegionalGrids: vi.fn(),
  getClientLeadPrice: vi.fn(),
  setClientLeadPrice: vi.fn(),
}));
const promos = vi.hoisted(() => ({ leadTypes: vi.fn(), leadTypeCatalog: vi.fn() }));
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: api, promosApi: promos }));
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ buttonLabel, onEmojiChange }: { buttonLabel: string; onEmojiChange: (emoji: string) => void }) =>
    <button type="button" aria-label={buttonLabel} onClick={() => onEmojiChange("🔥")} />,
}));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceDisplay: () => ({ currency: "UAH", primaryCurrency: "USD" }) }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2" } }) }));

const link = (over: Partial<TelegramAdvertiserLink> = {}): TelegramAdvertiserLink => ({
  id: "link-1", advertiserId: "client-1", channelName: "Cooking", channelId: "channel-1", name: "Morning",
  addedOn: "2026-12-01", url: "t.me/+one", archivedAt: null, lastUsedAt: null, plannedAt: null, ...over,
});
const channel = (over: Partial<TelegramAdvertiserChannel> = {}): TelegramAdvertiserChannel => ({
  id: "channel-1", advertiserId: "client-1", title: "🍳 Cooking", photoUrl: null, telegramChannelId: null,
  archivedAt: null, lastUsedAt: null, plannedAt: null, links: [link()], ...over,
});

const show = (canEdit = true, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  render(
    <QueryClientProvider client={client}>
      <CrmClientLinks advertiserId="client-1" canEdit={canEdit} />
    </QueryClientProvider>,
  );
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { selector: "input" }), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("the client's channels", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    promos.leadTypes.mockResolvedValue([]);
    promos.leadTypeCatalog.mockResolvedValue([{ name: "Скидки", iconId: null, iconPresentation: null, color: "#ef4444" }]);
    api.listAdvertiserLinks.mockResolvedValue([link()]);
    api.listAdvertiserChannels.mockResolvedValue([channel()]);
    api.listAdvertiserChannelPages.mockResolvedValue([]);
    api.listRegionalGrids.mockResolvedValue([]);
    api.getClientLeadPrice.mockResolvedValue({ leadUnitPrice: null, leadCurrency: null });
  });

  it("shows the channels and their actions without an explanatory heading", async () => {
    show();
    await screen.findByText("Cooking");
    expect(screen.queryByRole("heading", { name: "Client's channels" })).toBeNull();
    expect(screen.queryByText(/Paste a channel link/)).toBeNull();
    expect(screen.getByRole("button", { name: "Add channel" })).toBeInTheDocument();
  });

  it("shows the channel's creative type as its badge and saves a new one from the edit form", async () => {
    api.listAdvertiserChannels.mockResolvedValue([channel({ promoType: null })]);
    api.setAdvertiserChannelPromoType.mockResolvedValue({ promoType: "Скидки", canEdit: true, used: [] });
    renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CrmClientLinks advertiserId="client-1" canEdit />
    </QueryClientProvider>);
    await screen.findByText("Cooking");
    expect(document.querySelector("[data-promo-type]")).toBeNull();
    press("Edit Cooking");
    fireEvent.click(screen.getByRole("button", { name: /Type of creatives/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Скидки" }));
    press("Save");
    await waitFor(() => expect(api.setAdvertiserChannelPromoType).toHaveBeenCalledWith("client-1", "channel-1", "Скидки"));
    await waitFor(() => expect(document.querySelector('[data-promo-type="Скидки"]')).toHaveStyle({ backgroundColor: "#ef4444" }));
    expect(api.renameAdvertiserChannel).not.toHaveBeenCalled();
    expect(api.setAdvertiserChannelLeadPrice).not.toHaveBeenCalled();
  });

  it("does not offer the type when the API does not send it", async () => {
    show();
    await screen.findByText("Cooking");
    press("Edit Cooking");
    expect(screen.queryByRole("button", { name: /Type of creatives/ })).toBeNull();
  });

  it("uses the displayed currency in one money field in the side panel", async () => {
    api.setClientLeadPrice.mockResolvedValue({ leadUnitPrice: "12", leadCurrency: "UAH" });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClientLeadPrice advertiserId="client-1" canEdit compact />
    </QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Change: Price per lead" }));
    expect(screen.queryByRole("button", { name: "Currency" })).toBeNull();
    type("Price per lead", "12");
    press("Save price");
    await waitFor(() => expect(api.setClientLeadPrice).toHaveBeenCalledWith("client-1", "12", "UAH"));
  });

  it("invalidates inbox configuration after a client's lead price changes", async () => {
    api.setClientLeadPrice.mockResolvedValue({ leadUnitPrice: "12", leadCurrency: "UAH" });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = telegramCrmKeys.inboxConversationsList({ filter: "ALL" });
    client.setQueryData(key, { pages: [], pageParams: [] });
    render(<QueryClientProvider client={client}><ClientLeadPrice advertiserId="client-1" canEdit compact /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Change: Price per lead" }));
    type("Price per lead", "12");
    press("Save price");
    await waitFor(() => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
  });

  it("keeps an existing price in its original currency when editing", async () => {
    api.getClientLeadPrice.mockResolvedValue({ leadUnitPrice: "10", leadCurrency: "USD" });
    api.setClientLeadPrice.mockResolvedValue({ leadUnitPrice: "12", leadCurrency: "USD" });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClientLeadPrice advertiserId="client-1" canEdit compact />
    </QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Change: Price per lead" }));
    type("Price per lead", "12");
    press("Save price");
    await waitFor(() => expect(api.setClientLeadPrice).toHaveBeenCalledWith("client-1", "12", "USD"));
  });

  it("sets the client's price before there is any channel", async () => {
    api.listAdvertiserChannels.mockResolvedValue([]);
    api.listAdvertiserLinks.mockResolvedValue([]);
    api.getClientLeadPrice.mockResolvedValue({ leadUnitPrice: "10", leadCurrency: "UAH" });
    api.setClientLeadPrice.mockResolvedValue({ leadUnitPrice: "12", leadCurrency: "UAH" });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Change: Price per lead" }));
    type("Price per lead", "12");
    press("Save price");
    await waitFor(() => expect(api.setClientLeadPrice).toHaveBeenCalledWith("client-1", "12", "UAH"));
  });

  it("shows the client price once and clears an override only from channel editing", async () => {
    api.getClientLeadPrice.mockResolvedValue({ leadUnitPrice: "10", leadCurrency: "UAH" });
    api.listAdvertiserChannels.mockResolvedValue([channel(), channel({ id: "channel-2", title: "Own", links: [], leadUnitPrice: "20", leadCurrency: "UAH" })]);
    api.setAdvertiserChannelLeadPrice.mockResolvedValue(channel());
    show();
    expect(await screen.findByText("10грн")).toBeVisible();
    expect(screen.queryByText(/same as the client's/)).toBeNull();
    expect(screen.getByText(/20грн/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Use the client's price" })).toBeNull();
    press("Edit Own");
    press("Use the client's price");
    press("Save");
    await waitFor(() => expect(api.setAdvertiserChannelLeadPrice).toHaveBeenCalledWith("client-1", "channel-2", null, null));
  });

  it("switches between the active channels and the archive with two buttons", async () => {
    show();
    await screen.findByText("Cooking");
    expect(screen.getByRole("button", { name: "Active" })).toHaveAttribute("aria-pressed", "true");
    api.listAdvertiserChannels.mockResolvedValue([]);
    api.listAdvertiserLinks.mockResolvedValue([]);
    press("Archive");
    expect(await screen.findByText("The archive is empty.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archive" })).toHaveAttribute("aria-pressed", "true");
    press("Active");
    expect(await screen.findByText("Cooking")).toBeInTheDocument();
  });

  it("shows the picture and the subscribers Telegram gives, and says so when it gives none", async () => {
    api.listAdvertiserChannels.mockResolvedValue([channel(), channel({ id: "channel-2", title: "Travel", links: [] })]);
    api.listAdvertiserChannelPages.mockResolvedValue([{ channelId: "channel-1", photoUrl: "data:image/webp;base64,AA==", subscribers: 23107 }]);
    const { container } = show();
    // ICU versions differ on the case of the en-GB thousands suffix.
    expect(await screen.findByLabelText("Subscribers: 23,107")).toHaveTextContent(/^23\.1[kK]$/);
    expect(container.querySelector('img[src="data:image/webp;base64,AA=="]')).not.toBeNull();
    expect(screen.getAllByText("Telegram did not show the number of subscribers")).toHaveLength(1);
  });

  it("retries missing public details when reopened while retaining previously loaded details", async () => {
    api.listAdvertiserChannels.mockResolvedValue([channel(), channel({ id: "channel-2", title: "Travel", links: [] })]);
    api.listAdvertiserChannelPages
      .mockResolvedValueOnce([{ channelId: "channel-1", photoUrl: null, subscribers: 123 }])
      .mockResolvedValueOnce([{ channelId: "channel-2", photoUrl: null, subscribers: 456 }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = () => <QueryClientProvider client={client}><CrmClientLinks advertiserId="client-1" canEdit /></QueryClientProvider>;
    const first = render(view());
    expect(await screen.findByLabelText("Subscribers: 123")).toBeInTheDocument();
    first.unmount();
    render(view());
    expect(await screen.findByLabelText("Subscribers: 456")).toBeInTheDocument();
    expect(screen.getByLabelText("Subscribers: 123")).toBeInTheDocument();
  });

  it("says nothing about subscribers when nobody could ask", async () => {
    api.listAdvertiserChannelPages.mockRejectedValue({ response: { status: 404 } });
    show();
    await screen.findByText("Cooking");
    await waitFor(() => expect(api.listAdvertiserChannelPages).toHaveBeenCalled());
    expect(screen.queryByText(/Subscribers:|number of subscribers/)).toBeNull();
  });

  it("leaves the links in the flow of a window, not pinned to its bottom edge", async () => {
    const { container } = show();
    await screen.findByText("Cooking");
    // The rule of `globals.css` for window footers.
    expect(container.querySelectorAll('[class*="border-t"]:has(> button)')).toHaveLength(0);
  });

  it("deletes a channel after a question", async () => {
    api.deleteAdvertiserChannel.mockResolvedValue({ id: "channel-1" });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = telegramCrmKeys.inboxConversationsList({ filter: "ALL" });
    client.setQueryData(key, { pages: [], pageParams: [] });
    show(true, client);
    fireEvent.click(await screen.findByRole("button", { name: "Delete Cooking" }));
    expect(await screen.findByText(/all its links are deleted for good/)).toBeInTheDocument();
    expect(api.deleteAdvertiserChannel).not.toHaveBeenCalled();
    press("Delete");
    await waitFor(() => expect(api.deleteAdvertiserChannel).toHaveBeenCalledWith("client-1", "channel-1"));
    await waitFor(() => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
  });

  it("removes the regional grid once its last channel is deleted", async () => {
    const entry = { id: "entry", channelId: "channel-1", region: "Суми", isPrimary: true, verificationStatus: "match", channel: { title: "Cooking", archivedAt: null }, link: { url: "t.me/+one", archivedAt: null } };
    api.listRegionalGrids.mockResolvedValue([{ id: "grid", entries: [entry] }]);
    api.deleteAdvertiserChannel.mockImplementation(async () => {
      api.listRegionalGrids.mockResolvedValue([{ id: "grid", entries: [] }]);
      return { id: "channel-1" };
    });
    show();
    expect(await screen.findByText("Regional grids")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Delete Cooking" }));
    await screen.findByText(/all its links are deleted for good/);
    press("Delete");
    await waitFor(() => expect(screen.queryByText("Regional grids")).not.toBeInTheDocument());
  });

  it("explains why a channel from a deal is not deleted", async () => {
    api.deleteAdvertiserChannel.mockRejectedValue({ response: { status: 409, data: { message: "The link is used in deals" } } });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete Cooking" }));
    press("Delete");
    expect(await screen.findByRole("alert")).toHaveTextContent("Move it to the archive");
  });

  it("puts an emoji where the cursor is in the name of a link", async () => {
    api.updateAdvertiserLink.mockResolvedValue(link());
    show();
    await screen.findByText("Cooking");
    press("Links: 1");
    press("Edit Morning");
    const name = screen.getByLabelText<HTMLInputElement>("Link name (optional)");
    name.setSelectionRange(0, 0);
    const emoji = screen.getByRole("button", { name: "Add an emoji" });
    // The shared square button stands before the field, not inside it.
    expect(emoji.parentElement).toHaveClass("nx-icon-name-field");
    expect(emoji.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(name.closest(".nx-box")).not.toContainElement(emoji);
    press("Add an emoji");
    expect(name).toHaveValue("🔥Morning");
    press("Save");
    await waitFor(() => expect(api.updateAdvertiserLink).toHaveBeenCalledWith("client-1", "link-1", { name: "🔥Morning" }));
  });

  it("edits the channel's price per lead with its currency", async () => {
    api.listAdvertiserChannels.mockResolvedValue([channel({ leadUnitPrice: "10", leadCurrency: "UAH" })]);
    api.setAdvertiserChannelLeadPrice.mockResolvedValue(channel({ leadUnitPrice: "12.50", leadCurrency: "UAH" }));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Cooking" }));
    expect(screen.getByText("Currency")).toBeVisible();
    type("Price per lead", "12.50");
    press("Save");
    await waitFor(() => expect(api.setAdvertiserChannelLeadPrice).toHaveBeenCalledWith("client-1", "channel-1", "12.50", "UAH"));
  });

  it("keeps a successful rename and retries just the price after a failure", async () => {
    api.renameAdvertiserChannel.mockResolvedValue(channel({ title: "Books" }));
    api.setAdvertiserChannelLeadPrice.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(channel({ title: "Books", leadUnitPrice: "12", leadCurrency: "UAH" }));
    api.listAdvertiserChannels.mockResolvedValue([channel({ leadUnitPrice: "10", leadCurrency: "UAH" })]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Cooking" }));
    type("Channel name", "Books");
    type("Price per lead", "12");
    press("Save");
    await screen.findByRole("alert");
    press("Save");
    expect(await screen.findByText("Books")).toBeVisible();
    expect(api.renameAdvertiserChannel).toHaveBeenCalledOnce();
    expect(api.setAdvertiserChannelLeadPrice).toHaveBeenCalledTimes(2);
  });

  it("uses the client's currency for a first channel price without copying the amount", async () => {
    api.getClientLeadPrice.mockResolvedValue({ leadUnitPrice: "10", leadCurrency: "USD" });
    api.setAdvertiserChannelLeadPrice.mockResolvedValue(channel({ leadUnitPrice: "12", leadCurrency: "USD" }));
    show();
    await screen.findByText("10 USD");
    press("Edit Cooking");
    expect(screen.getByRole("textbox", { name: "Price per lead" })).toHaveValue("");
    type("Price per lead", "12");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    press("Save");
    await waitFor(() => expect(api.setAdvertiserChannelLeadPrice).toHaveBeenCalledWith("client-1", "channel-1", "12", "USD"));
  });

  it("offers other currencies without requiring finance access", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Cooking" }));
    fireEvent.click(screen.getByRole("button", { name: "Currency" }));
    expect(await screen.findByRole("button", { name: /GBP/ })).toBeVisible();
  });

  it("shows usage and count upfront, opening the links only on request", async () => {
    api.listAdvertiserChannels.mockResolvedValue([channel({
      chosen: true, chosenTitle: "Old choice", lastUsedAt: "2026-12-01T12:00:00Z", plannedAt: "2027-01-03T12:00:00Z",
    })]);
    show();
    expect(await screen.findByText("Cooking")).toBeInTheDocument();
    expect(screen.queryByText(/🍳|Old choice|Choose the channel|Change the channel/)).toBeNull();
    expect(screen.getByText(/Last used: 1 Dec/)).toBeVisible();
    expect(screen.getByText(/Planned for 3 Jan/)).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("Morning")).toBeNull();
    press("Links: 1");
    expect(screen.getAllByRole("link", { name: "t.me/+one" })).toHaveLength(1);
    expect(screen.getByText("Morning")).toBeInTheDocument();
    expect(screen.queryByText("Links without a channel")).toBeNull();
  });

  it("keeps links saved before channels in a list of their own", async () => {
    api.listAdvertiserLinks.mockResolvedValue([link(), link({ id: "old", channelId: null, name: null, channelName: "Travel", url: "t.me/old" })]);
    show();
    expect(await screen.findByText("Links without a channel")).toBeInTheDocument();
    expect(screen.getByText("Travel")).toBeInTheDocument();
  });

  it.each([
    ["links", null, "We have access · Through @our_admin, the Nexeloq bot"],
    ["none", "own", "No access · Links cannot be read: no account or bot of ours may manage them · Our channel in Nexeloq"],
  ] as const)("tells whether we can get the links, and through whom: %s", async (state, telegramChannelId, text) => {
    const through = state === "links" ? [{ kind: "account" as const, name: "@our_admin" }, { kind: "systemBot" as const, name: null }] : [];
    api.listAdvertiserChannels.mockResolvedValue([channel({ telegramChannelId, access: { state, through } })]);
    show();
    expect((await screen.findByText(/We have access|No access/)).parentElement).toHaveTextContent(text);
  });

  it.each(["none", "unknown"] as const)("says nothing about access to a channel that is not ours: %s", async (state) => {
    api.listAdvertiserChannels.mockResolvedValue([channel({ telegramChannelId: null, access: { state, through: [] } })]);
    show();
    await screen.findByText("Cooking");
    expect(screen.queryByText(/access|among the channels|Our channel/i)).toBeNull();
  });

  it.each([
    ["own", "Our channel in Nexeloq"],
    [null, null],
  ])("claims no rights an earlier API did not send: %s", async (telegramChannelId, text) => {
    api.listAdvertiserChannels.mockResolvedValue([channel({ telegramChannelId })]);
    show();
    await screen.findByText("Cooking");
    if (text) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/access/i)).toBeNull();
  });

  it("opens a centered dialog and puts the created channel first even with prior history", async () => {
    api.listAdvertiserChannelPages.mockResolvedValueOnce([]).mockResolvedValue([{ channelId: "new", photoUrl: null, subscribers: 345 }]);
    api.createAdvertiserChannel.mockResolvedValue(channel({ id: "new", title: "Books", links: [], lastUsedAt: "2026-12-01T10:00:00Z" }));
    show();
    await screen.findByText("Cooking");
    expect(screen.queryByLabelText("Link to the channel")).toBeNull();
    press("Add channel");
    expect(screen.getByRole("dialog", { name: "Add channel" }).parentElement).toHaveAttribute("data-centered");
    expect(screen.queryByLabelText("Channel name")).toBeNull();
    type("Link to the channel", " t.me/+new ");
    press("Save");
    await waitFor(() => expect(api.createAdvertiserChannel).toHaveBeenCalledWith("client-1", { url: "t.me/+new" }));
    expect(await screen.findByText("Books")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Books");
    expect(await screen.findByLabelText("Subscribers: 345")).toBeVisible();
  });

  it("explains that an expired invite needs a new link", async () => {
    api.createAdvertiserChannel.mockRejectedValue({ response: { status: 422, data: { code: "INVITE_LINK_EXPIRED" } } });
    show();
    await screen.findByText("Cooking");
    press("Add channel");
    type("Link to the channel", "t.me/+ExpiredTest");
    press("Save");
    expect(await screen.findByRole("alert")).toHaveTextContent("This link no longer works — ask for a new one");
    expect(screen.queryByLabelText("Channel name")).toBeNull();
  });

  it("asks for the name of a channel that is not ours", async () => {
    api.createAdvertiserChannel
      .mockRejectedValueOnce({ response: { status: 422, data: { code: "CHANNEL_NAME_REQUIRED" } } })
      .mockResolvedValue(channel());
    show();
    await screen.findByText("Cooking");
    press("Add channel");
    type("Link to the channel", "t.me/+new");
    press("Save");
    expect(await screen.findByRole("status")).toHaveTextContent("Type the name");
    type("Channel name", "Books");
    press("Save");
    await waitFor(() => expect(api.createAdvertiserChannel).toHaveBeenLastCalledWith("client-1", { url: "t.me/+new", title: "Books" }));
  });

  it("keeps the form closed while a slow answer is on its way, so the answer is not lost", async () => {
    let refuse: (reason: unknown) => void = () => undefined;
    api.createAdvertiserChannel.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
    show();
    await screen.findByText("Cooking");
    press("Add channel");
    type("Link to the channel", "t.me/+new");
    press("Save");
    await waitFor(() => expect(screen.getByLabelText("Link to the channel")).toBeDisabled());
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    refuse({ response: { status: 422, data: { code: "CHANNEL_NAME_REQUIRED" } } });
    await waitFor(() => expect(screen.getByLabelText("Channel name")).toBeEnabled());
    expect(screen.getByLabelText("Link to the channel")).toHaveValue("t.me/+new");
    expect(api.createAdvertiserChannel).toHaveBeenCalledOnce();
  });

  it("adds any number of named links to a channel", async () => {
    api.createAdvertiserLink.mockResolvedValue(link());
    show();
    await screen.findByText("Cooking");
    press("Links: 1");
    press("Add link");
    expect(screen.getByLabelText("Link name (optional)").closest(".nx-box")).not.toBeNull();
    expect(screen.getByLabelText("Link").closest(".nx-box")).not.toBeNull();
    type("Link name (optional)", "Evening");
    type("Link", "t.me/+two");
    press("Save");
    await waitFor(() =>
      expect(api.createAdvertiserLink).toHaveBeenCalledWith("client-1", { channelId: "channel-1", name: "Evening", url: "t.me/+two" }));
  });

  it("does not send the old channel name when only the address was changed", async () => {
    // The channel is renamed elsewhere while this form stays open.
    api.listAdvertiserLinks.mockResolvedValue([link({ channelId: null, name: null })]);
    api.listAdvertiserChannels.mockResolvedValue([]);
    api.updateAdvertiserLink.mockResolvedValue(link());
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Cooking" }));
    type("Link", "t.me/+fixed");
    press("Save");
    await waitFor(() => expect(api.updateAdvertiserLink).toHaveBeenCalledWith("client-1", "link-1", { url: "t.me/+fixed" }));
  });

  it("offers no changes to a reader", async () => {
    show(false);
    await screen.findByText("Cooking");
    expect(screen.queryByText(/Planned for/)).toBeNull();
    press("Links: 1");
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Active", "Archive", "Links: 1"]);
  });

  it("shows a link archived on its own when its channel is archived too", async () => {
    const archivedAt = "2026-12-20T00:00:00.000Z";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = telegramCrmKeys.inboxConversationsList({ filter: "ALL" });
    client.setQueryData(key, { pages: [], pageParams: [] });
    show(true, client);
    await screen.findByText("Cooking");
    // The channel answers only with the links that were live in it.
    api.listAdvertiserChannels.mockResolvedValue([channel({ archivedAt })]);
    api.listAdvertiserLinks.mockResolvedValue([link(), link({ id: "paused", url: "t.me/+paused", archivedAt })]);
    api.restoreAdvertiserLink.mockResolvedValue(link());
    press("Archive");
    expect(await screen.findByRole("link", { name: "t.me/+paused" })).toBeInTheDocument();
    press("Links: 1");
    expect(screen.getAllByRole("link", { name: "t.me/+one" })).toHaveLength(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Restore Cooking" }).at(-1)!);
    await waitFor(() => expect(api.restoreAdvertiserLink).toHaveBeenCalledWith("client-1", "paused"));
    await waitFor(() => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
  });

  it("shows archived channels and links apart, and brings a channel back", async () => {
    show();
    await screen.findByText("Cooking");
    api.listAdvertiserChannels.mockResolvedValue([channel({ id: "gone", title: "Gone", archivedAt: "2026-12-20T00:00:00.000Z", links: [link({ id: "g", channelId: "gone" })] })]);
    api.listAdvertiserLinks.mockResolvedValue([link({ id: "g", channelId: "gone" }), link({ id: "paused", url: "t.me/+paused", archivedAt: "2026-12-20T00:00:00.000Z" })]);
    press("Archive");
    expect(await screen.findByText("Gone")).toBeInTheDocument();
    press("Links: 1");
    expect(screen.getAllByRole("link", { name: "t.me/+one" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "t.me/+paused" })).toBeInTheDocument();
    expect(screen.queryByText("Links without a channel")).toBeNull();
    press("Restore Gone");
    await waitFor(() => expect(api.restoreAdvertiserChannel).toHaveBeenCalledWith("client-1", "gone"));
  });

  it("clears a manual name when another link is tried", async () => {
    api.createAdvertiserChannel.mockRejectedValue({ response: { status: 422, data: { code: "CHANNEL_NAME_REQUIRED" } } });
    show();
    await screen.findByText("Cooking");
    press("Add channel");
    type("Link to the channel", "t.me/+first");
    press("Save");
    await screen.findByLabelText("Channel name");
    type("Channel name", "Mine");
    type("Link to the channel", "t.me/+second");
    expect(screen.queryByLabelText("Channel name")).toBeNull();
    press("Save");
    await waitFor(() => expect(api.createAdvertiserChannel).toHaveBeenLastCalledWith("client-1", { url: "t.me/+second" }));
    expect(await screen.findByLabelText("Channel name")).toHaveValue("");
  });
});
