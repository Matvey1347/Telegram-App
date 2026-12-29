import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { telegramAdSalesApi, type Account } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { SaleDetailsModal } from "../ad-sales-sale-details-modal";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("./use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: ({ value, onChange }: { value: string; onChange: (id: string) => void }) =>
  <select aria-label="Seller" value={value} onChange={(event) => onChange(event.target.value)}><option value="">none</option><option value="m1">Mia</option><option value="m2">Noa</option></select> }));
vi.mock("../ad-sale-shared-post-editor", () => ({ AdSaleSharedPostEditor: ({ onSave }: { onSave: (draft: object) => Promise<void> }) =>
  <button type="button" onClick={() => void onSave({ title: "T" }).catch((cause: Error) => { document.body.dataset.refused = cause.message; })}>Save shared post</button> }));
vi.mock("@/lib/api", async (original) => {
  const api = await original<typeof import("@/lib/api")>();
  return { ...api, workspaceMembersApi: { ...api.workspaceMembersApi, select: async () => [{ id: "m1", user: { name: "Mia" } }, { id: "m2", user: { name: "Noa" } }] } };
});

type Props = React.ComponentProps<typeof SaleDetailsModal>;
const placement = (id: string, extra = {}) => ({ id, telegramChannelId: id, scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", updatedAt: "1", status: "RESERVED",
  agreedPrice: "50", recommendedPrice: "50", minimumPrice: "0", paidAllocatedAmount: "0", currency: "USD", telegramAdProductId: "f", topDurationMinutesSnapshot: 60, feedDurationHoursSnapshot: 24, ...extra });
const deal = { id: "a", advertiserId: "ann", advertiserName: "Ann", advertiserNameSnapshot: "Ann", advertiserTelegramSnapshot: "@ann_lee",
  advertiser: { displayName: "Ann", telegramUsername: "@ann_lee", photoUrl: "https://example.com/ann.jpg" }, sellerMemberId: "m1",
  status: "CONFIRMED", origin: "DIRECT", settlementCurrency: "USD", updatedAt: "1", totalAgreedAmount: "100", totalPaidAmount: "0", outstandingAmount: "100", payments: [],
  placements: [placement("news"), placement("city")] } as unknown as TelegramAdSale;
const accounts = [{ id: "usd", name: "Card", currency: "USD", isActive: true }] as unknown as Account[];
const boris = { id: "boris", displayName: "Boris", telegramUsername: "@boris_shop", photoUrl: null, totalSalesCount: 0 };

let props: Props;
const open = (sale = deal, extra: Partial<Props> = {}) => {
  Object.assign(props, { sale }, extra);
  const tree = () => <AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}><I18nProvider initialLocale="en">
    <QueryClientProvider client={client}><ToastProvider><SaleDetailsModal {...props} /></ToastProvider></QueryClientProvider></I18nProvider></AppearanceProvider>;
  const client = new QueryClient(), view = render(tree());
  return { ...view, update: (next: Partial<Props>) => { Object.assign(props, next); view.rerender(tree()); } };
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const edit = (card: string) => fireEvent.click(button(`Edit: ${card}`));
const back = () => fireEvent.click(button("Back"));
const save = () => fireEvent.click(button("Save changes"));
const review = (name: string) => screen.getByRole("region", { name });
const saved = () => vi.mocked(props.onSave).mock.lastCall![1];
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
// A closed window takes its extra history entry away a moment later; the next test starts after that.
afterEach(async () => {
  cleanup();
  await waitFor(() => expect((window.history.state as { nxUnsavedDeal?: boolean } | null)?.nxUnsavedDeal).toBeUndefined());
});
beforeEach(() => {
  vi.spyOn(telegramAdSalesApi, "listAdvertisers").mockResolvedValue({ items: [boris, { ...boris, id: "ann", displayName: "Ann", telegramUsername: "ann_lee" }] } as never);
  delete document.body.dataset.refused;
  props = { open: true, sale: deal, onClose: vi.fn(), accounts, settings: undefined, rates: undefined,
    channels: [{ id: "news", title: "News" }, { id: "city", title: "City" }] as never, productsByChannelId: { news: [{ id: "f", name: "1/24" }, { id: "g", name: "2/48" }] } as never,
    onSave: vi.fn(async () => undefined), onAction: vi.fn(async () => undefined), onUpdateSharedPost: vi.fn(async () => undefined), onSearchAdvertisers: vi.fn(async () => []) };
});

describe("the summary shows exactly what will be saved", () => {
  it("keeps the chosen client while a placement is opened, and saves that client", async () => {
    open();
    edit("Client");
    fireEvent.click(await screen.findByRole("radio", { name: /Boris/ }));
    back();
    edit("When");
    fireEvent.click(button(/^News/));
    back();
    back();
    expect(review("Client")).toHaveTextContent("Boris");
    // Ann's picture is not Boris's.
    expect(review("Client").querySelector("img[src*='ann']")).toBeNull();
    save();
    await waitFor(() => expect(saved()).toMatchObject({ advertiserId: "boris", buyerContact: "@boris_shop" }));
  });

  it("shows and saves a cleared client as a sale without one", async () => {
    open();
    edit("Client");
    fireEvent.change(screen.getByRole("textbox", { name: "Client" }), { target: { value: "" } });
    back();
    expect(review("Client")).toHaveTextContent("Direct sale");
    expect(review("Client")).not.toHaveTextContent("Ann");
    save();
    await waitFor(() => expect(saved()).toMatchObject({ advertiserId: null, buyerContact: "" }));
  });

  it("sees no change when the deal's own client is chosen again", async () => {
    open();
    edit("Client");
    fireEvent.click(await screen.findByRole("radio", { name: /Boris/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Ann/ }));
    back();
    expect(review("Client")).toHaveTextContent("Ann");
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("changes and clears the seller through Back and Save", async () => {
    open();
    await waitFor(() => expect(review("Client")).toHaveTextContent("Mia"));
    edit("Client");
    type("Seller", "m2");
    back();
    expect(review("Client")).toHaveTextContent("Noa");
    edit("Client");
    type("Seller", "");
    back();
    expect(review("Client")).toHaveTextContent("Not assigned");
    save();
    await waitFor(() => expect(saved().sellerMemberId).toBeNull());
  });

  it("counts typed prices, and a cleared one as zero", async () => {
    open();
    edit("Payment");
    fireEvent.click(button(/^News/));
    type("Price (USD)", "100");
    back();
    back();
    expect(screen.getByRole("heading", { name: "150 USD" })).toBeInTheDocument();
    expect(review("Payment")).toHaveTextContent("Amount150 USD");
    edit("Payment");
    fireEvent.click(button(/^News/));
    type("Price (USD)", "");
    back();
    expect(button(/^News/)).toHaveTextContent("News0 USD");
    back();
    expect(screen.getByRole("heading", { name: "50 USD" })).toBeInTheDocument();
    save();
    await waitFor(() => expect(saved().placements).toEqual([expect.objectContaining({ id: "news", agreedPrice: 0 })]));
  });

  it("shows the typed sum of a payment", () => {
    open({ ...deal, totalPaidAmount: "40", outstandingAmount: "60", payments: [{ id: "pay", accountId: "usd", amount: "40", currency: "USD",
      paidAt: "2030-02-01T10:00:00.000Z", status: "ACTIVE", allocations: [] }] } as unknown as TelegramAdSale);
    expect(review("Payment")).toHaveTextContent("Received40 USD");
    edit("Payment");
    fireEvent.click(button(/^\+/));
    type("Amount (USD)", "50");
    back();
    back();
    expect(review("Payment")).toHaveTextContent("Received50 USD");
    expect(review("Payment")).not.toHaveTextContent("Left");
  });

  it("shows no format once «No format» is chosen", async () => {
    open();
    expect(review("When")).toHaveTextContent("1/24");
    edit("When");
    fireEvent.click(button(/^News/));
    fireEvent.click(button("No format selected"));
    back();
    expect(button(/^News/)).not.toHaveTextContent("1/24");
    back();
    expect(review("When")).toHaveTextContent(/10:00(?! · )/);
    save();
    await waitFor(() => expect(saved().placements).toEqual([expect.objectContaining({ id: "news", telegramAdProductId: null })]));
  });
});

describe("nothing typed is lost without a question", () => {
  const asked = () => screen.queryByText("Discard changes?");
  const discard = () => fireEvent.click(within(screen.getAllByRole("dialog").at(-1)!).getByRole("button", { name: "Discard changes" }));
  const change = () => { edit("Client"); type("Seller", "m2"); back(); };

  it("keeps the edited seller when a swipe is cancelled in the discard question", () => {
    open();
    change();
    const swipe = (dialog: HTMLElement) => {
      const handle = dialog.querySelector<HTMLElement>(".nx-menu-grab")!;
      handle.setPointerCapture = vi.fn();
      for (const [type, clientY] of [["pointerdown", 10], ["pointermove", 120], ["pointerup", 120]] as const) {
        fireEvent(handle, Object.assign(new MouseEvent(type, { bubbles: true, clientY }), { isPrimary: true, pointerId: 1 }));
      }
    };
    const sheet = screen.getByRole("dialog");
    swipe(sheet);
    expect(asked()).toBeVisible();
    swipe(screen.getAllByRole("dialog").at(-1)!);
    expect(screen.getByRole("dialog")).toBe(sheet);
    expect(props.onClose).not.toHaveBeenCalled();
    edit("Client");
    expect(screen.getByLabelText("Seller")).toHaveValue("m2");
  });

  it("closes at once while nothing is typed", () => {
    open();
    fireEvent.click(button("Close"));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it.each([["the cross", () => fireEvent.click(button("Close"))], ["Escape", () => fireEvent.keyDown(screen.getByRole("heading", { name: "100 USD" }), { key: "Escape" })],
    ["the backdrop", () => { const layer = screen.getByRole("dialog"); fireEvent.pointerDown(layer); fireEvent.click(layer); }],
    ["the system's back gesture", () => fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }))],
    ["the cross inside a step", () => { if (screen.queryByRole("button", { name: "Edit: Client" })) edit("Client"); fireEvent.click(button("Close the deal")); }]])("asks on %s", async (_name, leave) => {
    open();
    change();
    leave();
    expect(asked()).toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(button("Continue editing"));
    expect(asked()).toBeNull();
    leave();
    discard();
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("asks when the browser goes back, and leaves history as it was after saving", async () => {
    window.history.replaceState({ page: 1 }, "");
    open();
    change();
    // An extra entry of the same page takes the press.
    expect(window.history.state).toEqual({ page: 1, nxUnsavedDeal: true });
    act(() => window.history.back());
    expect(await screen.findByText("Discard changes?")).toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(button("Continue editing"));
    expect(review("Client")).toHaveTextContent("Noa");
    save();
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    await waitFor(() => expect(window.history.state).toEqual({ page: 1 }));
    expect(asked()).toBeNull();
  });

  it("asks about a payment typed but not sent", () => {
    open(deal, { onCreatePayment: vi.fn(async () => undefined) });
    fireEvent.click(button("Record payment"));
    type("Amount (USD)", "7");
    back();
    fireEvent.click(button("Close"));
    expect(asked()).toBeInTheDocument();
  });

  it("asks before «Leads paid» leaves a payment typed but not sent", () => {
    const leads = { ...deal, dealKind: "LEADS", leadUnitPrice: "5", leadCount: 20 } as unknown as TelegramAdSale;
    open(leads, { onCreatePayment: vi.fn(async () => undefined), onPayLeads: vi.fn() });
    const typed = () => { edit("Payment"); fireEvent.click(button("Record payment")); };
    typed();
    type("Amount (USD)", "7");
    back();
    back();
    fireEvent.click(button("Leads paid"));
    expect(asked()).toBeInTheDocument();
    expect(props.onPayLeads).not.toHaveBeenCalled();
    fireEvent.click(button("Continue editing"));
    typed();
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("7");
    back();
    back();
    fireEvent.click(button("Leads paid"));
    discard();
    expect(props.onPayLeads).toHaveBeenCalledOnce();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("keeps a payment typed but not sent while a placement is changed and saved", async () => {
    const view = open(deal, { onCreatePayment: vi.fn(async () => undefined) });
    // The dialog hands over the fresh deal as soon as the save is through.
    props.onSave = vi.fn(async () => view.update({ sale: { ...deal, updatedAt: "2" } as TelegramAdSale }));
    view.update({});
    fireEvent.click(button("Record payment"));
    type("Amount (USD)", "7");
    back();
    edit("When");
    fireEvent.click(button(/^News/));
    type("Time", "11:00");
    save();
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull());
    fireEvent.click(button("Close"));
    expect(asked()).toBeInTheDocument();
    fireEvent.click(button("Continue editing"));
    fireEvent.click(button("Record payment"));
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("7");
    fireEvent.click(button("Record payment"));
    await waitFor(() => expect(props.onCreatePayment).toHaveBeenCalledWith(expect.objectContaining({ updatedAt: "2" }), expect.objectContaining({ amount: 7 })));
    await waitFor(() => expect(review("Client")).toBeInTheDocument());
    fireEvent.click(button("Close"));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("does not show an external-change warning when the saved deal arrives before saving finishes", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const view = open(deal, { onSave: vi.fn(() => pending) });
    edit("When");
    fireEvent.click(button(/^News/));
    type("Time", "11:00");
    save();
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    view.update({ sale: { ...deal, updatedAt: "2" } as TelegramAdSale });
    expect(screen.queryByText(/This deal was updated elsewhere/)).toBeNull();
    await act(async () => finish());
  });

  it("does not show an external-change warning while recording a payment", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const view = open(deal, { onCreatePayment: vi.fn(() => pending) });
    fireEvent.click(button("Record payment"));
    fireEvent.click(button("Record payment"));
    await waitFor(() => expect(props.onCreatePayment).toHaveBeenCalledOnce());
    view.update({ sale: { ...deal, updatedAt: "2" } as TelegramAdSale });
    expect(screen.queryByText(/This deal was updated elsewhere/)).toBeNull();
    await act(async () => finish());
  });

  it("shows an external-change warning after a conflicting save fails", async () => {
    let reject!: (error: Error) => void;
    const pending = new Promise<void>((_, fail) => { reject = fail; });
    const view = open(deal, { onSave: vi.fn(() => pending) });
    edit("When");
    fireEvent.click(button(/^News/));
    type("Time", "11:00");
    save();
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    view.update({ sale: { ...deal, updatedAt: "2" } as TelegramAdSale });
    expect(screen.queryByText(/This deal was updated elsewhere/)).toBeNull();
    await act(async () => reject(new Error("Conflict")));
    expect(await screen.findByText(/This deal was updated elsewhere/)).toBeInTheDocument();
  });

  it("suggests the new sum of the deal when the payment was only opened", async () => {
    const view = open(deal, { onCreatePayment: vi.fn(async () => undefined) });
    fireEvent.click(button("Record payment"));
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("100");
    back();
    view.update({ sale: { ...deal, updatedAt: "2", totalAgreedAmount: "150", outstandingAmount: "150" } as TelegramAdSale });
    fireEvent.click(button("Record payment"));
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("150");
  });

  const link = () => { fireEvent.click(button("Add: Post")); fireEvent.click(button(/^News/)); fireEvent.click(screen.getByRole("radio", { name: /link/i }));
    fireEvent.change(screen.getByPlaceholderText(/t\.me/), { target: { value: "https://t.me/news/5" } }); return () => screen.queryByPlaceholderText(/t\.me/); };
  const time = () => { edit("When"); fireEvent.click(button("Date, time or format for all")); type("Time for all", "18:30"); return () => screen.queryByLabelText("Time for all"); };
  const format = () => { edit("When"); fireEvent.click(button("Date, time or format for all")); fireEvent.click(button("1/24")); return () => screen.queryByLabelText("Time for all"); };
  const escape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  it.each([["a post link", "Back", link, back], ["a post link", "Escape", link, escape], ["a time for all", "Back", time, back],
    ["a time for all", "Escape", time, escape], ["a format for all", "Back", format, back]])("asks about %s on %s, and leaves one screen only", (_what, _how, fill, leave) => {
    open(deal, { productsByChannelId: { news: [{ id: "f", name: "1/24" }], city: [{ id: "h", name: "1/24" }] } as never });
    const field = fill();
    leave();
    expect(asked()).toBeInTheDocument();
    fireEvent.click(button("Continue editing"));
    expect(field()).toBeInTheDocument();
    leave();
    discard();
    expect(asked()).toBeNull();
    expect(field()).toBeNull();
    expect(button("Back")).toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
    back();
    fireEvent.click(button("Close"));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("leaves a refused time for all on its own screen", async () => {
    open(deal, { onSave: vi.fn().mockRejectedValue(new Error("The server is busy")) });
    time();
    fireEvent.click(button("Apply to all"));
    expect(await screen.findByText(/server is busy/)).toBeInTheDocument();
    expect(screen.getByLabelText("Time for all")).toHaveValue("18:30");
    back();
    discard();
    back();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});

describe("a save that did not happen", () => {
  it("keeps the link, so the next try sends it again", async () => {
    open(deal, { onSave: vi.fn().mockRejectedValueOnce(new Error("The server is busy")).mockResolvedValue(undefined) });
    fireEvent.click(button("Add: Post"));
    fireEvent.click(button(/^News/));
    fireEvent.click(screen.getByRole("radio", { name: /link/i }));
    const link = screen.getByPlaceholderText(/t\.me/);
    fireEvent.change(link, { target: { value: "https://t.me/news/5" } });
    save();
    expect(await screen.findByText(/server is busy/)).toBeInTheDocument();
    expect(link).toHaveValue("https://t.me/news/5");
    save();
    await waitFor(() => expect(props.onSave).toHaveBeenCalledTimes(2));
    expect(saved().placements).toEqual([expect.objectContaining({ postAttachment: { telegramPostUrl: "https://t.me/news/5" } })]);
  });

  it("does not write the shared post over typed changes or over a newer deal", async () => {
    const shared = { ...deal, placements: ["news", "city"].map((id) => placement(id, { managedPostId: `m-${id}`, managedPost: { title: "T", text: "same", imageUrls: [], buttonRows: [], telegramMessageUrls: [] } })) } as unknown as TelegramAdSale;
    const view = open(shared);
    edit("Client");
    type("Seller", "m2");
    back();
    edit("Post");
    fireEvent.click(button(/^Shared post for all/));
    expect(screen.getByRole("alert")).toHaveTextContent("Save or discard your changes to the deal first.");
    back();
    fireEvent.click(button("Discard changes"));
    edit("Post");
    fireEvent.click(button(/^Shared post for all/));
    view.update({ sale: { ...shared, updatedAt: "2" } as TelegramAdSale });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save shared post" }));
    await waitFor(() => expect(document.body.dataset.refused).toBeTruthy());
    expect(props.onUpdateSharedPost).not.toHaveBeenCalled();
  });
});
