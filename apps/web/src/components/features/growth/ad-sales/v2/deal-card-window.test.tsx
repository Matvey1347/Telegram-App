import { lazy } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LazyDealSheet } from "./deal-sheet";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { telegramAdSalesApi, telegramChannelNetworksApi, type Account } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { SaveStoppedError } from "../use-ad-sale-edit-job";
import { SaleDetailsModal } from "../ad-sales-sale-details-modal";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
const auth = vi.hoisted(() => ({ access: { isOwner: true, permissionKeys: [] as string[] } }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: auth.access } }) }));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJob: () => ({ job: null }) }));
vi.mock("./use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => <p>Seller field</p> }));

type Props = React.ComponentProps<typeof SaleDetailsModal>;
const deal = {
  id: "a", advertiserId: null, advertiserName: "Ann Lee", status: "DRAFT", origin: "DIRECT", settlementCurrency: "USD", updatedAt: "1",
  totalAgreedAmount: "10", totalPaidAmount: "0", outstandingAmount: "10", payments: [],
  placements: [{ id: "p", telegramChannelId: "c", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", updatedAt: "1",
    status: "DRAFT", agreedPrice: "10", recommendedPrice: "10", minimumPrice: "0", paidAllocatedAmount: "0", currency: "USD" }],
} as unknown as TelegramAdSale;
const paid = { ...deal, totalPaidAmount: "4", outstandingAmount: "6", payments: [{ id: "pay", accountId: "usd", amount: "4", currency: "USD",
  paidAt: "2030-02-01T10:00:00.000Z", status: "RECORDED", allocations: [{ telegramAdSalePlacementId: "p", amount: "4", currency: "USD" }] }] } as unknown as TelegramAdSale;
const accounts = [{ id: "usd", name: "Card", currency: "USD", isActive: true }] as unknown as Account[];

let props: Props;
const card = (sale = deal, extra: Partial<Props> = {}, design: "v2" | "classic" = "v2") => {
  Object.assign(props, { sale }, extra);
  return <AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="en">
    <QueryClientProvider client={new QueryClient()}><ToastProvider><SaleDetailsModal {...props} /></ToastProvider></QueryClientProvider>
  </I18nProvider></AppearanceProvider>;
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const edit = (card: string) => fireEvent.click(button(`Edit: ${card}`));
/** The screen of the deal window: its question, or its name on the first screen. */
const screens = () => screen.getAllByRole("dialog").map((dialog) => (within(dialog).queryAllByRole("heading", { level: 3 })
  .find((heading) => heading.hasAttribute("tabindex") && !heading.hasAttribute("data-initial-focus")) ?? within(dialog).getAllByRole("heading", { level: 2 })[0]).textContent);
beforeEach(() => {
  auth.access = { isOwner: true, permissionKeys: [] };
  props = { open: true, sale: deal, onClose: vi.fn(), accounts, channels: [], productsByChannelId: {}, settings: undefined, rates: undefined,
    onSave: vi.fn(async () => undefined), onAction: vi.fn(async () => undefined), onCreatePayment: vi.fn(async () => undefined),
    onDeletePayment: vi.fn(async () => undefined) };
});

describe("v2 deal window", () => {
  it("keeps one open sheet while the dashboard editor and the deal load", async () => {
    let finishLoading!: () => void;
    const bundle = new Promise<void>((resolve) => { finishLoading = resolve; });
    const Editor = lazy(async () => {
      await bundle;
      return { default: ({ sale }: Pick<Props, "sale">) => card(deal, { sale }) };
    });
    const dashboard = (sale: Props["sale"]) => <LazyDealSheet onClose={props.onClose}>
      <Editor sale={sale} />
    </LazyDealSheet>;
    const show = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    try {
      const view = render(dashboard(null));
      const dialog = screen.getByRole("dialog");
      const sheet = dialog.querySelector("section");
      expect(within(dialog).getByRole("status")).toBeVisible();
      await act(async () => finishLoading());
      expect(screen.getByRole("dialog")).toBe(dialog);
      view.rerender(dashboard(deal));
      expect(screen.getByText("Ann Lee")).toBeVisible();
      expect(within(dialog).getByRole("heading", { name: /10 USD/ })).toHaveFocus();
      expect(screen.getByRole("dialog")).toBe(dialog);
      expect(dialog.querySelector("section")).toBe(sheet);
      expect(show).toHaveBeenCalledTimes(1);
    } finally {
      show.mockRestore();
    }
  });

  it("opens a reserved leads deal with seven linked placements and no lead price yet", () => {
    const sale = { ...deal, dealKind: "LEADS", status: "RESERVED", leadUnitPrice: null, leadCount: null,
      financeSkipped: true, settlementCurrency: "UAH", placements: Array.from({ length: 7 }, (_, index) => ({
        ...deal.placements[0], id: `p${index}`, telegramChannelId: `c${index}`, timezone: "Europe/Kyiv",
        scheduledAt: "2030-12-29T16:10:00.000Z", status: "SCHEDULED", managedPostId: `m${index}`,
        managedPost: { id: `m${index}`, title: "Ad", text: "Ad text" },
      })) } as unknown as TelegramAdSale;
    render(card(sale));
    expect(screen.getByRole("region", { name: "Client" })).toHaveTextContent("Leads");
  });

  it("says that the only placement did not go out, even when its post carries no error", () => {
    const missed = { ...deal, placements: [{ ...deal.placements[0], status: "MISSED", scheduledAt: "2020-03-01T10:00:00.000Z", managedPostId: "m" }] };
    render(card(missed as unknown as TelegramAdSale));
    expect(screen.getByText("not published")).toBeInTheDocument();
    expect(screen.queryByText("publication pending")).toBeNull();
  });

  // #272: the server refuses every change of the deal until its job ends.
  it.each(["v2", "classic"] as const)("the %s card shows how the posts of a new deal are made, and offers no other post meanwhile", (design) => {
    const waiting = { ...deal, status: "RESERVED", placements: [{ ...deal.placements[0], status: "RESERVED" }] } as unknown as TelegramAdSale;
    const activeJob = { id: "job", kind: "ad_sale.checkout", status: "RUNNING", progress: { phase: "CREATING_POSTS", completed: 1, total: 4, failed: 0 } } as TelegramAdSale["activeJob"];
    const view = render(card(waiting, {}, design));
    expect(screen.queryByRole("progressbar")).toBeNull();
    if (design === "v2") expect(button("Add post")).toBeVisible();
    view.rerender(card({ ...waiting, activeJob }, {}, design));
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "1 / 4");
    if (design === "v2") expect(screen.queryByRole("button", { name: "Add post" })).toBeNull();
  });

  it("keeps a payment typed halfway through Back and sends exactly that payment", async () => {
    render(card());
    fireEvent.click(button("Record payment"));
    expect(screens()).toEqual(["New payment"]);
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "7" } });
    fireEvent.click(button("Back"));
    expect(screens()).toEqual(["Deal"]);
    fireEvent.click(button("Record payment"));
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("7");
    fireEvent.click(button("Record payment"));
    await waitFor(() => expect(props.onCreatePayment).toHaveBeenCalledWith(deal, expect.objectContaining({
      accountId: "usd", amount: 7, currency: "USD", allocations: [{ placementId: "p", amount: 7 }],
    })));
    // The prototype returns to the deal instead of closing it.
    await waitFor(() => expect(screens()).toEqual(["Deal"]));
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("treats one recorded payment as the whole payment of a regular deal", () => {
    render(card(paid));
    expect(screen.getByText("Received", { selector: ".rounded-full" })).toBeInTheDocument();
    expect(screen.queryByText("Left to receive")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Record/ })).toBeNull();
    edit("Payment");
    expect(screen.queryByRole("button", { name: /payment$/i })).toBeNull();
    fireEvent.click(button(/^Telegram channel/));
    expect(screen.queryByText("Left to receive")).toBeNull();
  });

  it("keeps taking parts of the money for a leads deal", async () => {
    const leads = { ...paid, dealKind: "LEADS", leadUnitPrice: "5", leadCount: 2 } as TelegramAdSale;
    render(card(leads));
    expect(screen.getByRole("region", { name: "Payment" })).toHaveTextContent(/Received4 USDLeft to receive6 USD/);
    fireEvent.click(button("Record payment"));
    expect(screen.getByText("Deal 10 USD, received 4 USD, left 6 USD")).toBeInTheDocument();
    fireEvent.click(button("Record payment"));
    await waitFor(() => expect(props.onCreatePayment).toHaveBeenCalledWith(leads, expect.objectContaining({
      amount: 6, allocations: [{ placementId: "p", amount: 6 }],
    })));
  });

  it("names the client's channel a deal per request advertises", () => {
    const leads = { ...paid, dealKind: "LEADS", placements: [{ ...paid.placements[0], advertisedChannel: "Mirror" }] } as TelegramAdSale;
    render(card(leads));
    expect(screen.getByText("Advertises").parentElement).toHaveTextContent(/Mirror$/);
    expect(screen.getByRole("region", { name: "Client" })).not.toHaveTextContent("Mirror");
  });

  it("shows the advertised channel beside the post, or says it is undetermined", () => {
    const leads = { ...paid, dealKind: "LEADS", placements: [{ ...paid.placements[0], managedPostId: "m", managedPost: { title: "Ad", text: "Ad" } }] } as TelegramAdSale;
    render(card(leads));
    expect(within(screen.getByRole("region", { name: "Post" })).getByText("Channel not identified")).toBeVisible();
  });

  describe("says what the deal is about by name", () => {
    const channels = ["a", "b", "c"].map((id) => ({ id, title: `Channel ${id}`, photoUrl: null })) as unknown as Props["channels"];
    const row = (caption: string) => screen.getByText(caption, { selector: "span" }).parentElement!;
    const sold = (posts: object[], extra: object = {}) => ({ ...deal, dealKind: "LEADS", placements: posts.map((post, index) => ({
      ...deal.placements[0], id: `p${index}`, telegramChannelId: "ab"[index], ...post })), ...extra }) as unknown as TelegramAdSale;
    const network = (ids: string[], id = "n") => ({ id, name: id === "n" ? "Psychology" : "All", iconPresentation: { type: "unicode", value: "🧠" }, channels: ids.map((channel) => ({ id: channel })) });
    const networks = (...list: object[]) => vi.spyOn(telegramChannelNetworksApi, "listOptions").mockResolvedValue(list as never);

    it("names the network made of exactly its channels, with its emoji", async () => {
      networks(network(["a", "b"], "system-all"), network(["b", "a"]));
      render(card(sold([{}, {}]), { channels }));
      await waitFor(() => expect(row("Channels")).toHaveTextContent(/^Channels🧠Psychology$/));
    });

    it("lists the channels when a network has one more, or is the built-in one of all channels", async () => {
      const read = networks(network(["a", "b"], "system-all"), network(["a", "b", "c"]));
      render(card(sold([{}, {}]), { channels }));
      await waitFor(() => expect(read).toHaveBeenCalled());
      await read.mock.results[0].value;
      expect(row("Channels")).toHaveTextContent("Channel a, Channel b");
    });

    it("shows the picture of the advertised channel", () => {
      networks();
      render(card(sold([{}, {}], { advertisedChannels: [{ title: "Mirror", photoUrl: "https://x.test/m.jpg", placementIds: ["p0", "p1"] }] }), { channels }));
      expect(row("Advertises")).toHaveTextContent("Mirror");
      expect(row("Advertises").querySelector("img")?.getAttribute("src")).toContain("m.jpg");
      expect(row("Advertises").querySelector(".lucide-megaphone")).toBeNull();
    });

    it("keeps long channel and post names with emoji on one truncating line", () => {
      const channel = ("📣 " + "Very long advertised channel ".repeat(12)).trim();
      const post = ("🔔 " + "Very long post title ".repeat(12)).trim();
      render(card(sold([{ managedPostId: "m", managedPost: { title: post } }], {
        advertisedChannels: [{ title: channel, photoUrl: "https://x.test/m.jpg", placementIds: ["p0"] }],
      }), { channels }));
      for (const name of [channel, post]) expect(screen.getByText(name)).toHaveClass("truncate");
    });

    it.each([
      ["its title, whose emoji replaces the document icon", { managedPostId: "m", managedPost: { title: "⏳ Time is up", text: "Other" } }, "⏳ Time is up", false],
      ["its title with the document icon", { managedPostId: "m", managedPost: { title: "Time is up", text: "🔥 Other" } }, "Time is up", true],
      ["the start of its text instead of a stand-in title", { managedPostId: "m", managedPost: { title: "Advertising post", text: "\n**First line**\nSecond" } }, "First line", true],
      ["the text of a post linked from the channel", { telegramPostId: "t", telegramPost: { id: "t", text: "🔥 From the channel" } }, "🔥 From the channel", false],
      ["that it exists when it has no words", { managedPostId: "m", managedPost: { title: "", text: null } }, "Post added", true],
    ])("names the post by %s", (_, post, name, icon) => {
      networks();
      render(card(sold([post, post]), { channels }));
      expect(row("Post")).toHaveTextContent(`Post${name}`);
      expect(Boolean(row("Post").querySelector("svg"))).toBe(icon);
    });

    it("tells how many placements have the named post", () => {
      networks();
      render(card(sold([{ managedPostId: "m", managedPost: { title: "Time is up", text: "" } }, {}]), { channels }));
      expect(row("Post")).toHaveTextContent("PostTime is up1 of 2");
    });

    it("shows the activity in one line and keeps its words for a screen reader", () => {
      networks();
      const telegramPost = { id: "t", viewsCount: 2000, reactionsCount: 2, commentsCount: 0, forwardsCount: 1 };
      render(card(sold([{ telegramPostId: "t", telegramPost }, { telegramPostId: "t", telegramPost }]), { channels }));
      const activity = screen.getByRole("region", { name: "Ad activity" });
      expect(within(activity).getAllByRole("definition").map((item) => item.textContent)).toEqual(["4,000", "4", "0", "2"]);
      expect(within(activity).getAllByRole("term").map((item) => item.textContent)).toEqual(["Views", "Reactions", "Comments", "Forwards"]);
      for (const word of ["Views", "Reactions", "Comments", "Forwards"]) {
        expect(within(activity).getByText(word)).toHaveClass("sr-only");
        expect(within(activity).getByTitle(word)).toBeInTheDocument();
      }
    });
  });

  it("opens a recorded payment in its own screen and saves its new sum", async () => {
    render(card(paid));
    edit("Payment");
    fireEvent.click(button(/^\+.*4.*Card, 1 Feb 10:00/));
    expect(screens()).toEqual(["Payment"]);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "5" } });
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(paid, expect.objectContaining({ placements: [],
      payments: [expect.objectContaining({ id: "pay", amount: 5, allocations: [{ placementId: "p", amount: 5 }] })] }), expect.anything()));
    await waitFor(() => expect(screens()).toEqual(["Deal"]));
  });

  it("saves an edited payment with its account hidden", async () => {
    auth.access = { isOwner: false, permissionKeys: ["adSales.sales.view", "adSales.sales.editAny", "adSales.sales.registerPayment"] };
    const hidden = { ...paid, payments: paid.payments!.map(({ accountId: _accountId, ...payment }) => payment) } as TelegramAdSale;
    render(card(hidden, { accounts: [] }));
    edit("Payment");
    fireEvent.click(button(/^\+.*4.*Account, 1 Feb 10:00/));
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "5" } });
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(hidden, expect.objectContaining({
      payments: [expect.objectContaining({ id: "pay", accountId: undefined, amount: 5 })],
    }), expect.anything()));
  });

  it("asks before an account of another currency moves the whole deal", async () => {
    render(card(paid, { onChangeCurrency: vi.fn(async () => undefined),
      accounts: [...accounts, { id: "eur", name: "Euro", currency: "EUR", isActive: true }] as unknown as Account[] }));
    edit("Payment");
    fireEvent.click(button(/^\+/));
    fireEvent.click(button("Euro (EUR)"));
    expect(props.onChangeCurrency).not.toHaveBeenCalled();
    fireEvent.click(button("Change currency to EUR"));
    await waitFor(() => expect(props.onChangeCurrency).toHaveBeenCalledWith(paid, { accountId: "eur", currency: "EUR" }));
  });

  it("makes the deal free only after Save", async () => {
    render(card());
    edit("Payment");
    fireEvent.click(screen.getByRole("switch", { name: "Free" }));
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(deal, expect.objectContaining({ freeDeal: true }), expect.anything()));
  });

  it("sends an unpaid leads deal to «Leads paid», unless something typed would be lost", () => {
    // The server marks a new leads deal as having no money until it is paid.
    const leads = { ...deal, status: "RESERVED", dealKind: "LEADS", leadUnitPrice: null, leadCount: null, totalAgreedAmount: "0", outstandingAmount: "0", financeSkipped: true,
      placements: [{ ...deal.placements[0], agreedPrice: "0" }] } as unknown as TelegramAdSale;
    render(card(leads, { onPayLeads: vi.fn() }));
    expect(screen.getByText("Not paid")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Payment" })).toHaveTextContent("no price set");
    expect(screen.queryByText("Free")).toBeNull();
    fireEvent.click(button("Leads paid"));
    expect(props.onPayLeads).toHaveBeenCalledOnce();
    edit("Client");
    fireEvent.change(screen.getByRole("textbox", { name: "Client" }), { target: { value: "@new" } });
    fireEvent.click(button("Back"));
    expect(screen.queryByRole("button", { name: "Leads paid" })).toBeNull();
    expect(button("Save changes")).toBeInTheDocument();
  });

  it("shows a deferred lead total as an estimate without creating a debt", () => {
    const leads = { ...deal, status: "RESERVED", dealKind: "LEADS", leadUnitPrice: "5", leadCount: 10,
      totalAgreedAmount: "0", totalPaidAmount: "0", outstandingAmount: "0", financeSkipped: false,
      placements: [{ ...deal.placements[0], agreedPrice: "0" }] } as unknown as TelegramAdSale;
    render(card(leads, { onPayLeads: vi.fn() }));
    expect(screen.getByRole("heading", { name: /Estimate.*50/ })).toBeVisible();
    expect(screen.getByText("Not paid")).toBeInTheDocument();
  });

  it("shows the deal as the cards of the sale review, without what was cancelled", () => {
    render(card({ ...paid, origin: "REPEAT", placements: [...paid.placements, { ...paid.placements[0], id: "off", telegramChannelId: "x", status: "CANCELLED" }] } as TelegramAdSale,
      { channels: [{ id: "c", title: "City" }, { id: "x", title: "Dropped" }] as never }));
    const review = (name: string) => screen.getByRole("region", { name });
    expect(review("Client")).toHaveTextContent(/Ann Lee.*Origin.*Repeat/);
    expect(review("Where")).toHaveTextContent("City");
    expect(review("Where")).not.toHaveTextContent("Dropped");
    expect(review("When")).toHaveTextContent("Fri 1 Mar 10:00");
    expect(review("Payment")).toHaveTextContent(/Amount10 USDReceived4 USDAccount.*Card/);
    expect(review("Post").textContent).toBe("PostAdd");
    expect(button("Add: Post")).toBeInTheDocument();
  });

  it("changes the client: one of the base keeps its name, a typed username needs no @", async () => {
    const boris = { id: "boris", displayName: "Boris", telegramUsername: null, totalSalesCount: 0 };
    vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [boris] } as never);
    const { unmount } = render(card());
    edit("Client");
    fireEvent.click(await screen.findByRole("radio", { name: /Boris/ }));
    expect(screen.getByRole("textbox", { name: "Client" })).toHaveValue("Boris");
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(deal, expect.objectContaining({ advertiserId: "boris", client: { name: "Boris", telegram: null } }), expect.anything()));
    unmount();
    render(card(deal, { onSearchAdvertisers: vi.fn(async () => []) }));
    edit("Client");
    fireEvent.change(screen.getByRole("textbox", { name: "Client" }), { target: { value: "New_Client" } });
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(props.onSave).toHaveBeenLastCalledWith(deal, expect.objectContaining({ advertiserId: null, buyerContact: "@new_client" }), expect.anything()));
  });

  it("closes only the delete-payment window on Escape", () => {
    render(card(paid));
    edit("Payment");
    fireEvent.click(button(/^\+/));
    fireEvent.click(button("Delete transaction"));
    expect(screens()).toEqual(["Payment", "Delete finance transaction"]);
    fireEvent.keyDown(within(screen.getAllByRole("dialog")[1]).getByRole("switch"), { key: "Escape" });
    expect(screens()).toEqual(["Payment"]);
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("returns by Back, closes everything by the cross and names a leads deal", () => {
    render(card({ ...deal, dealKind: "LEADS", leadUnitPrice: "5", leadCount: 2 } as TelegramAdSale));
    expect(screens()).toEqual(["Leads deal"]);
    edit("Client");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Client" }), { key: "Escape" });
    expect(screens()).toEqual(["Leads deal"]);
    expect(props.onClose).not.toHaveBeenCalled();
    edit("Client");
    fireEvent.click(button("Close the deal"));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("offers Save only for typed changes and does not let an action drop them", async () => {
    render(card(paid));
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    edit("Client");
    fireEvent.click(button("Origin"));
    fireEvent.click((await screen.findAllByRole("option"))[2]);
    fireEvent.click(button("Back"));
    expect(screen.getByText("Your changes are not saved yet.")).toBeInTheDocument();
    edit("Payment");
    fireEvent.click(button(/^\+/));
    fireEvent.click(button("Delete transaction"));
    fireEvent.click(within(screen.getAllByRole("dialog")[1]).getByRole("button", { name: "Delete transaction" }));
    expect(await screen.findByText("Save or discard your changes to the deal first.")).toBeInTheDocument();
    expect(props.onDeletePayment).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getAllByRole("dialog")[1]).getByRole("button", { name: "Back" }));
    fireEvent.click(button("Save changes"));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(paid, expect.objectContaining({ origin: "REPEAT", placements: [], payments: [] }), expect.anything()));
    await waitFor(() => expect(screen.queryByText("Your changes are not saved yet.")).toBeNull());
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("follows the server while nothing is typed, and asks first when something is", () => {
    const { rerender } = render(card());
    const renamed = { ...deal, updatedAt: "2", totalAgreedAmount: "25" } as TelegramAdSale;
    rerender(card(renamed));
    expect(screen.queryByText(/updated elsewhere/)).toBeNull();
    expect(screen.getByRole("heading", { name: "25 USD" })).toBeInTheDocument();
    fireEvent.click(button("Record payment"));
    rerender(card({ ...renamed, updatedAt: "3" } as TelegramAdSale));
    expect(screen.getByText(/updated elsewhere/)).toBeInTheDocument();
  });
});

describe("v2 deal: rights", () => {
  const can = (...permissionKeys: string[]) => { auth.access = { isOwner: false, permissionKeys: ["adSales.sales.view", ...permissionKeys] }; };
  const names = () => screen.getAllByRole("button").map((item) => item.getAttribute("aria-label") ?? item.textContent);

  it("only shows the deal to a member who may not edit it", () => {
    can();
    render(card(deal, { onPayLeads: vi.fn(), onDeleteSale: vi.fn() }));
    expect(screen.getByRole("region", { name: "Payment" })).toHaveTextContent("10 USD");
    expect(names()).toEqual(["Close"]);
    fireEvent.click(screen.getByText("More actions"));
    expect(screen.queryByRole("button", { name: "Edit deal" })).toBeNull();
    expect(screen.getByRole("link", { name: /campaign/i })).toBeInTheDocument();
  });

  it("shows the advertised channel to a read-only member even without a post", () => {
    can();
    const leads = { ...deal, dealKind: "LEADS", placements: [{ ...deal.placements[0], advertisedChannel: "Mirror" }] } as TelegramAdSale;
    render(card(leads));
    expect(screen.getByRole("region", { name: "Post" })).toHaveTextContent("Mirror");
  });

  it("does not offer payments to a member who may edit but not record them", () => {
    can("adSales.sales.editAny");
    render(card(paid, { onChangeCurrency: vi.fn(), onDeleteSale: vi.fn() }));
    expect(screen.queryByRole("button", { name: "Delete deal" })).toBeNull();
    edit("Client");
    expect(button("Leads")).toBeDisabled();
    fireEvent.click(button("Back"));
    edit("Payment");
    expect(screen.queryByRole("button", { name: /^\+/ })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(button(/^Telegram channel/)).toBeInTheDocument();
  });

  it("does not offer to record money without that right, and offers it with it", () => {
    can("adSales.sales.editOwn");
    const { unmount } = render(card());
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
    unmount();
    can("adSales.sales.editOwn", "adSales.sales.registerPayment");
    render(card());
    expect(button("Record payment")).toBeInTheDocument();
  });
});

describe("v2 deal: money in two currencies", () => {
  const euro = { ...paid.payments![0], id: "old", amount: "50", currency: "EUR", allocations: [] };
  it("shows an old payment in euros apart, without a remainder", () => {
    render(card({ ...paid, dealKind: "LEADS", leadUnitPrice: "5", leadCount: 2, totalPaidAmount: "54", outstandingAmount: "0", payments: [...paid.payments!, euro] } as TelegramAdSale));
    const money = screen.getByRole("region", { name: "Payment" });
    expect(money).toHaveTextContent("Received4 USD + 50 EUR");
    expect(money).not.toHaveTextContent("Left to receive");
    expect(screen.queryByTestId("leads-outstanding")).toBeNull();
    // How much is left is unknown, so the deal is not called unpaid; the payment step still takes one more part.
    expect(screen.queryByText("Not paid")).toBeNull();
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
    edit("Payment");
    expect(button("One more payment")).toBeInTheDocument();
    expect(screen.queryByTestId("lead-balance")).toBeNull();
  });

  it("counts a regular deal paid in euros as received", () => {
    render(card({ ...deal, totalPaidAmount: "50", outstandingAmount: "0", payments: [euro] } as TelegramAdSale));
    expect(screen.getByRole("region", { name: "Payment" })).toHaveTextContent("Received50 EUR");
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
    // The payment step does not offer a second payment either.
    edit("Payment");
    expect(button(/^\+50 EUR/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /payment$/i })).toBeNull();
  });
});

describe("v2 deal: more actions", () => {
  it("offers only applicable sections for a deal without placements", () => {
    render(card({ ...deal, externalChannelOwner: "Owner", placements: [] } as TelegramAdSale));
    fireEvent.click(screen.getByText("More actions"));
    fireEvent.click(button("Edit deal"));
    expect(button("Client")).toBeVisible();
    expect(button("Payment")).toBeVisible();
    for (const section of ["Where", "When", "Post"]) expect(screen.queryByRole("button", { name: section })).toBeNull();
  });

  it("shows save controls after returning to the editor with changes", async () => {
    render(card());
    fireEvent.click(screen.getByText("More actions"));
    fireEvent.click(button("Edit deal"));
    fireEvent.click(button("Client"));
    fireEvent.click(button("Origin"));
    fireEvent.click((await screen.findAllByRole("option"))[2]);
    fireEvent.click(button("Back"));
    expect(button("Save changes")).toBeVisible();
    expect(button("Discard changes")).toBeVisible();
  });

  it("shows the reason a save from the editor was refused", async () => {
    render(card(paid));
    fireEvent.click(screen.getByText("More actions"));
    fireEvent.click(button("Edit deal"));
    fireEvent.click(button("Payment"));
    fireEvent.click(button(/^\+/));
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "" } });
    fireEvent.click(button("Back"));
    fireEvent.click(button("Back"));
    fireEvent.click(button("Save changes"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a payment amount greater than zero");
    expect(props.onSave).not.toHaveBeenCalled();
  });
  it("opens the deal editor from more actions and returns to it from a section", () => {
    render(card());
    fireEvent.click(screen.getByText("More actions"));
    fireEvent.click(button("Edit deal"));
    expect(screens()).toEqual(["Edit deal"]);
    fireEvent.click(button("Client"));
    expect(screens()).toEqual(["Who bought it?"]);
    fireEvent.click(button("Back"));
    expect(screens()).toEqual(["Edit deal"]);
    fireEvent.click(button("Back"));
    expect(screens()).toEqual(["Deal"]);
  });
  const later = (id: string, extra = {}) => ({ ...deal.placements[0], id, telegramChannelId: `c-${id}`, ...extra });
  const format = (channel: string, name: string) => ({ id: `${channel}-${name}`, name });
  const many = { ...deal, status: "RESERVED", placements: [later("p"), later("q"),
    later("out", { status: "PUBLISHED", publishedAt: "2026-01-01T10:00:00.000Z", telegramPostId: "tg" })] } as unknown as TelegramAdSale;

  it("changes the time and format of every placement still ahead in one step", async () => {
    render(card(many, { productsByChannelId: { "c-p": [format("p", "1/24"), format("p", "2/48")], "c-q": [format("q", "1/24")] } as never }));
    edit("When");
    fireEvent.click(button("Date, time or format for all"));
    expect(button("Apply to all")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "2/48" })).toBeNull();
    fireEvent.click(button("1/24"));
    fireEvent.change(screen.getByLabelText("Time for all"), { target: { value: "18:30" } });
    fireEvent.click(button("Apply to all"));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    expect(vi.mocked(props.onSave).mock.calls[0][1].placements).toEqual([
      expect.objectContaining({ id: "p", scheduledAt: "2030-03-01T18:30:00.000Z", telegramAdProductId: "p-1/24" }),
      expect.objectContaining({ id: "q", scheduledAt: "2030-03-01T18:30:00.000Z", telegramAdProductId: "q-1/24" }),
    ]);
    await waitFor(() => expect(screens()).toEqual(["Deal"]));
  });

  it("keeps the entered time and shows a save failure inside the all placements screen", async () => {
    props.onSave = vi.fn(async () => { throw new Error("The native schedule changed or is already claimed"); });
    render(card(many));
    edit("When");
    fireEvent.click(button("Date, time or format for all"));
    fireEvent.change(screen.getByLabelText("Time for all"), { target: { value: "18:30" } });
    fireEvent.click(button("Apply to all"));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Could not save changes.");
    expect(screen.getByLabelText("Time for all")).toHaveValue("18:30");
  });

  it("says why the job of the save has stopped", async () => {
    props.onSave = vi.fn(async () => { throw new SaveStoppedError("Too many scheduled messages"); });
    render(card(many));
    edit("When");
    fireEvent.click(button("Date, time or format for all"));
    fireEvent.change(screen.getByLabelText("Time for all"), { target: { value: "18:30" } });
    fireEvent.click(button("Apply to all"));
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Too many scheduled messages");
  });

  it("moves placements of different zones to one moment and leaves a passed one alone", async () => {
    render(card({ ...many, placements: [later("p", { timezone: "Europe/Warsaw" }), later("q", { timezone: "Europe/Kyiv" }),
      later("past", { scheduledAt: "2020-01-01T10:00:00.000Z" })] } as TelegramAdSale, { workspaceTimezone: "Europe/Warsaw" }));
    edit("When");
    fireEvent.click(button("Date, time or format for all"));
    fireEvent.change(screen.getByLabelText("Time for all"), { target: { value: "18:30" } });
    fireEvent.click(button("Apply to all"));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    expect(vi.mocked(props.onSave).mock.calls[0][1].placements.map(({ id, scheduledAt, timezone }) => [id, scheduledAt, timezone])).toEqual([
      ["p", "2030-03-01T17:30:00.000Z", "Europe/Warsaw"], ["q", "2030-03-01T17:30:00.000Z", "Europe/Kyiv"]]);
  });

  it("asks before the publications are deleted", async () => {
    render(card(many));
    fireEvent.click(button(/^Delete publications/));
    expect(screens()).toEqual(["Deal", "Delete publications"]);
    fireEvent.keyDown(within(screen.getAllByRole("dialog")[1]).getByText(/are cancelled|will be/), { key: "Escape" });
    expect(screens()).toEqual(["Deal"]);
    expect(props.onAction).not.toHaveBeenCalled();
    fireEvent.click(button(/^Delete publications/));
    fireEvent.click(within(screen.getAllByRole("dialog")[1]).getByRole("button", { name: "Delete publications" }));
    await waitFor(() => expect(props.onAction).toHaveBeenCalledWith(many, "delete-publications", undefined));
  });

  it("offers no deletion of the publications while a job works on the deal", () => {
    const activeJob = { id: "job", kind: "ad_sale.cancel_publications", status: "RUNNING", progress: { phase: "DELETING", completed: 0, total: 2, failed: 0 } } as TelegramAdSale["activeJob"];
    render(card({ ...many, activeJob }));
    expect(screen.queryByRole("button", { name: /^Delete publications/ })).toBeNull();
  });

  it("deletes the deal after the question, and says why it could not", async () => {
    const onDeleteSale = vi.fn().mockRejectedValueOnce(new Error("Telegram is busy")).mockResolvedValue(undefined);
    const { unmount } = render(card(many, { onDeleteSale }));
    fireEvent.click(button("Delete deal"));
    const confirm = () => fireEvent.click(within(screen.getAllByRole("dialog")[1]).getByRole("button", { name: "Delete deal" }));
    confirm();
    expect(await screen.findByText("Telegram is busy")).toBeInTheDocument();
    confirm();
    await waitFor(() => expect(screens()).toEqual(["Deal"]));
    expect(onDeleteSale).toHaveBeenCalledTimes(2);
    unmount();
    // The calendar opens the same card without the right to delete the deal.
    render(card(many, { onDeleteSale: undefined }));
    expect(screen.queryByRole("button", { name: "Delete deal" })).toBeNull();
  });

  it("sends the confirmation to the bot", async () => {
    const send = vi.spyOn(telegramAdSalesApi, "sendToBot").mockResolvedValue({ status: "SENT" } as never);
    render(card(many));
    fireEvent.click(button(/^Confirmation to the bot/));
    expect(await screen.findByText("Confirmation sent to Telegram.")).toBeInTheDocument();
    expect(send.mock.calls[0][0]).toBe("a");
  });
});
