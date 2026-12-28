import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account, TelegramChannel } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { PAYMENT_KEY_TAKEN } from "@telegram-system/shared";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { SaleDetailsModal } from "./ad-sales-sale-details-modal";

vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("./v2/use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => <p>Seller field</p> }));
vi.mock("@/components/features/growth/crm/crm-client-field", () => ({ CrmClientField: () => <p>Client field</p> }));

/** 4 leads × 2 paid with 8, then the count became 6: 12 agreed, 8 received, 4 owed (#9440). */
const owing = {
  id: "a", advertiserName: "Ann", status: "RESERVED", origin: null, settlementCurrency: "USD",
  dealKind: "LEADS", leadUnitPrice: "2", leadCount: 6,
  totalAgreedAmount: "12", totalPaidAmount: "8", outstandingAmount: "4",
  placements: [{ id: "p", telegramChannelId: "c", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", status: "RESERVED",
    agreedPrice: "12", recommendedPrice: "12", minimumPrice: "0", paidAllocatedAmount: "8", currency: "USD" }],
  payments: [{ id: "pay", accountId: "usd", amount: "8", currency: "USD", paidAt: "2030-02-01T10:00:00.000Z", status: "ACTIVE",
    allocations: [{ telegramAdSalePlacementId: "p", amount: "8", currency: "USD" }] }],
} as unknown as TelegramAdSale;

type Design = "classic" | "v2";
type Sent = { idempotencyKey: string };

function open(design: Design, patch: Partial<TelegramAdSale> = {}, onCreatePayment = vi.fn(async (...sent: unknown[]): Promise<void> => void sent), onPayLeads?: () => void) {
  const sale = { ...owing, ...patch } as TelegramAdSale;
  const onSave = vi.fn(async () => undefined);
  const client = new QueryClient();
  const card = (shown: TelegramAdSale) => <AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="en">
    <QueryClientProvider client={client}><ToastProvider><SaleDetailsModal
      open sale={shown} onClose={vi.fn()} accounts={[{ id: "usd", name: "Card", currency: "USD", isActive: true }] as unknown as Account[]}
      channels={[{ id: "c", title: "Channel" }] as unknown as TelegramChannel[]} productsByChannelId={{ c: [] }}
      settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn(async () => undefined)}
      onDeletePayment={vi.fn(async () => undefined)} onCreatePayment={onCreatePayment} onPayLeads={onPayLeads}
    /></ToastProvider></QueryClientProvider>
  </I18nProvider></AppearanceProvider>;
  const { rerender, unmount } = render(card(sale));
  return { sale, onCreatePayment, onSave, unmount, refresh: (next: Partial<TelegramAdSale>) => rerender(card({ ...sale, ...next } as TelegramAdSale)) };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const amount = () => screen.getByLabelText("Amount (USD)");
const type = (value: string) => fireEvent.change(amount(), { target: { value } });
const add = () => click("Record payment");
const send = (design: Design) => click(design === "v2" ? "Record payment" : "Create transaction");
const leave = (design: Design) => click(design === "v2" ? "Back" : "Cancel");
const warning = () => screen.queryByText(/will not be recorded twice/);
const failing = (cause: Error) => vi.fn((...sent: unknown[]) => { void sent; return Promise.reject<void>(cause); });
/** What the HTTP client throws for an answer of the server. */
const answer = (status: number, message = "x") => {
  const config: InternalAxiosRequestConfig = { headers: new AxiosHeaders() };
  return new AxiosError(`Answer ${status}`, undefined, config, null, { status, statusText: "", headers: {}, config, data: { message } } satisfies AxiosResponse);
};
const sentIn = (mock: ReturnType<typeof open>["onCreatePayment"], call: number) => mock.mock.calls[call][1] as Sent;
/** The deal once the server has recorded that receipt of 1 USD. */
const listing = ({ idempotencyKey }: Sent) => ({ updatedAt: "2", totalPaidAmount: "9", outstandingAmount: "3",
  payments: [...owing.payments!, { ...owing.payments![0], id: "pay-2", amount: "1", idempotencyKey, allocations: [] }] });

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe.each(["classic", "v2"] as const)("paying the debt of a partly paid leads deal (%s)", (design) => {
  it("records a second receipt for what is left and keeps the first", async () => {
    const { sale, onCreatePayment, onSave } = open(design);
    add();
    // Only the new receipt is on screen: the recorded one cannot be rewritten by mistake.
    expect(amount()).toHaveValue("4");
    send(design);
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(1));
    expect(onCreatePayment).toHaveBeenCalledWith(sale, expect.objectContaining({
      accountId: "usd", amount: 4, currency: "USD", allocations: [{ placementId: "p", amount: 4 }],
    }));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("repeats the very same request after a lost answer, also when the form was left for minutes", async () => {
    const { onCreatePayment } = open(design, {}, failing(new Error("Response lost")));
    add();
    send(design);
    expect(await screen.findByText("Response lost")).toBeInTheDocument();
    expect(warning()).toBeInTheDocument();
    leave(design);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    add();
    send(design);
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(2));
    expect(sentIn(onCreatePayment, 1)).toEqual(sentIn(onCreatePayment, 0));
    expect(sentIn(onCreatePayment, 0).idempotencyKey).toEqual(expect.any(String));
  });

  it("repeats a part payment as it was sent after the whole card was closed mid-request", async () => {
    const { onCreatePayment, unmount } = open(design, {}, vi.fn((...sent: unknown[]) => new Promise<void>(() => void sent)));
    add();
    type("1.5");
    send(design);
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(1));
    unmount();
    vi.setSystemTime(Date.now() + 5 * 60_000);
    open(design, {}, onCreatePayment);
    add();
    expect(amount()).toHaveValue("1.5");
    expect(warning()).toBeInTheDocument();
    send(design);
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(2));
    expect(sentIn(onCreatePayment, 1)).toEqual(sentIn(onCreatePayment, 0));
  });

  it("starts a new payment once the reopened deal lists the unanswered one", async () => {
    const { onCreatePayment, unmount } = open(design, {}, failing(new Error("Response lost")));
    add();
    type("1");
    send(design);
    await screen.findByText("Response lost");
    unmount();
    open(design, listing(sentIn(onCreatePayment, 0)));
    add();
    expect(amount()).toHaveValue("3");
    expect(warning()).not.toBeInTheDocument();
  });

  it("starts a new payment after a refusal, but keeps the unanswered one when the server did not look at it", async () => {
    const { onCreatePayment } = open(design, {}, failing(answer(400)));
    const again = async (cause: Error, calls: number) => {
      onCreatePayment.mockImplementation(failing(cause));
      send(design);
      await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(calls));
      await screen.findByText(cause.message);
      return sentIn(onCreatePayment, calls - 1).idempotencyKey;
    };
    add();
    const refused = await again(answer(400), 1);
    expect(warning()).not.toBeInTheDocument();
    const lost = await again(answer(504), 2);
    expect(lost).not.toBe(refused);
    // Signed out, then a conflict: the receipt of the lost answer may still be recorded.
    expect(await again(answer(401), 3)).toBe(lost);
    expect(await again(answer(409), 4)).toBe(lost);
    expect(warning()).toBeInTheDocument();
  });

  it("repeats only the unanswered request until its outcome is known, whatever is typed meanwhile", async () => {
    let lose: (reason: Error) => void = () => undefined;
    const { onCreatePayment } = open(design, {}, vi.fn((...sent: unknown[]) => new Promise<void>((_, reject) => { void sent; lose = reject; })));
    const attempt = async (cause: Error, calls: number) => {
      send(design);
      await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(calls));
      expect(amount()).toBeDisabled();
      type("2.5");
      lose(cause);
      await screen.findByText(cause.message);
      return sentIn(onCreatePayment, calls - 1);
    };
    add();
    type("1");
    const first = await attempt(new Error("Response lost"), 1);
    // The server may still be recording it: a corrected sum could end up next to it.
    expect(amount()).toBeDisabled();
    type("3");
    expect(amount()).toHaveValue("1");
    expect(await attempt(answer(504), 2)).toEqual(first);
    // Refused for good, so it was never recorded, and the sum can be corrected.
    expect(await attempt(answer(400), 3)).toEqual(first);
    expect(warning()).not.toBeInTheDocument();
    expect(amount()).toBeEnabled();
    type("3");
    const corrected = await attempt(answer(504), 4);
    expect(corrected).toMatchObject({ amount: 3 });
    expect(corrected.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it("starts anew when the unanswered receipt was recorded and cancelled since", async () => {
    const { onCreatePayment } = open(design, {}, failing(new Error("Response lost")));
    add();
    type("1");
    send(design);
    await screen.findByText("Response lost");
    onCreatePayment.mockImplementation(failing(answer(409, PAYMENT_KEY_TAKEN)));
    send(design);
    // The deal does not list a cancelled receipt, so only this answer can tell; without it the form would stay locked.
    await waitFor(() => expect(amount()).toBeEnabled());
    expect(amount()).toHaveValue("4");
    expect(warning()).not.toBeInTheDocument();
  });

  it("sends the payment once when the browser does not store anything, and still repeats it as it was sent", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
    const { onCreatePayment } = open(design, {}, failing(new Error("Response lost")));
    add();
    send(design);
    expect(await screen.findByText("Response lost")).toBeInTheDocument();
    expect(onCreatePayment).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    send(design);
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(2));
    expect(sentIn(onCreatePayment, 1)).toEqual(sentIn(onCreatePayment, 0));
  });

  it.each([
    ["is recorded", undefined, false],
    ["is refused", answer(400), false],
    ["is lost again", new Error("Lost again"), false],
    ["is recorded, when it was repeated only after the new one", undefined, true],
  ])("keeps the new payment of one tab when the old one, repeated in another tab, %s", async (_name, outcome, late) => {
    const tab = (onCreatePayment: ReturnType<typeof open>["onCreatePayment"]) => {
      const { unmount } = open(design, {}, onCreatePayment);
      const card = within(screen.getAllByRole("dialog").at(-1)!);
      const press = (name: string) => fireEvent.click(card.getByRole("button", { name }));
      press("Record payment");
      return { card, unmount, send: () => press(design === "v2" ? "Record payment" : "Create transaction"), add: () => press("Record payment"),
        amount: () => card.getByLabelText("Amount (USD)") };
    };
    const firstSends = failing(new Error("Response lost"));
    const first = tab(firstSends);
    fireEvent.change(first.amount(), { target: { value: "1" } });
    first.send();
    await first.card.findByText("Response lost");

    let settle: () => void = () => undefined;
    const secondSends = vi.fn((...sent: unknown[]) => new Promise<void>((resolve, reject) => { void sent; settle = () => outcome ? reject(outcome) : resolve(); }));
    const second = tab(secondSends);
    expect(second.amount()).toHaveValue("1");
    if (!late) second.send();

    firstSends.mockImplementationOnce(async () => undefined);
    first.send();
    await waitFor(() => expect(first.card.queryByLabelText("Amount (USD)")).toBeNull());
    await first.card.findByRole("button", { name: "Record payment" });
    first.add();
    fireEvent.change(first.amount(), { target: { value: "2" } });
    first.send();
    await first.card.findByText("Response lost");
    expect(sentIn(firstSends, 2)).toMatchObject({ amount: 2 });

    if (late) second.send();
    await waitFor(() => expect(secondSends).toHaveBeenCalledTimes(1));
    expect(sentIn(secondSends, 0)).toEqual(sentIn(firstSends, 0));
    settle();
    await (outcome ? second.card.findByText(outcome.message) : waitFor(() => expect(second.card.queryByLabelText("Amount (USD)")).toBeNull()));
    first.unmount();
    second.unmount();

    // Forgotten, the new payment would go out once more under another key.
    const { onCreatePayment } = open(design);
    add();
    expect(amount()).toHaveValue("2");
    send(design);
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(1));
    expect(sentIn(onCreatePayment, 0)).toEqual(sentIn(firstSends, 2));
  });

  it("does not call a receipt sent when the card stopped it", async () => {
    const { onCreatePayment, refresh, unmount } = open(design);
    add();
    type("1");
    refresh({ updatedAt: "2", outstandingAmount: "4" });
    send(design);
    expect(await screen.findByText("Reload the latest deal before creating a payment.")).toBeInTheDocument();
    expect(onCreatePayment).not.toHaveBeenCalled();
    expect(warning()).not.toBeInTheDocument();
    unmount();
    open(design);
    add();
    expect(amount()).toHaveValue("4");
  });
});

describe("the receipt form of each window", () => {
  it("locks the classic block while the money is on the way", () => {
    open("classic", {}, vi.fn((...sent: unknown[]) => new Promise<void>(() => void sent)));
    add();
    send("classic");
    // Closing or switching the block now would drop the form.
    for (const name of ["Edit transaction", "Delete transaction", "Cancel", "Saving…"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });

  it("still edits the recorded receipt in the classic block, and cancelling the new one closes it", () => {
    open("classic");
    add();
    leave("classic");
    expect(screen.queryByLabelText("Amount (USD)")).not.toBeInTheDocument();
    click("Edit transaction");
    expect(amount()).toHaveValue("8");
  });

  it("pays the debt from the v2 payment screen when the first screen offers «Leads paid»", async () => {
    const onPayLeads = vi.fn();
    const { onCreatePayment } = open("v2", {}, undefined, onPayLeads);
    click("Edit: Payment");
    click("One more payment");
    expect(amount()).toHaveValue("4");
    send("v2");
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ amount: 4 })));
    expect(onPayLeads).not.toHaveBeenCalled();
  });

  it("offers the first payment for a new leads deal with no total yet", () => {
    open("v2", { totalAgreedAmount: "0", totalPaidAmount: "0", outstandingAmount: "0", leadCount: null,
      financeSkipped: true, payments: [], placements: [{ ...owing.placements[0], agreedPrice: "0", paidAllocatedAmount: "0" }] } as Partial<TelegramAdSale>);
    click("Edit: Payment");
    click("Record payment");
    expect(amount()).toBeInTheDocument();
  });

  it("offers no further payment when the total becomes zero after a foreign-currency receipt", () => {
    open("v2", { leadCount: 0, totalAgreedAmount: "0", outstandingAmount: "0",
      placements: [{ ...owing.placements[0], agreedPrice: "0" }],
      payments: [{ ...owing.payments![0], currency: "EUR" }] } as Partial<TelegramAdSale>);
    click("Edit: Payment");
    expect(screen.queryByRole("button", { name: "One more payment" })).not.toBeInTheDocument();
  });

  it("offers no further payment when its own currency covers the total alongside a foreign receipt", () => {
    open("v2", { leadCount: 4, totalAgreedAmount: "8", outstandingAmount: "0",
      placements: [{ ...owing.placements[0], agreedPrice: "8" }],
      payments: [...owing.payments!, { ...owing.payments![0], id: "foreign", currency: "EUR" }] } as Partial<TelegramAdSale>);
    click("Edit: Payment");
    expect(screen.queryByRole("button", { name: "One more payment" })).not.toBeInTheDocument();
  });

  it("empties the v2 form, which stays open, when the reloaded deal lists the unanswered receipt", async () => {
    const { onCreatePayment, refresh } = open("v2", {}, failing(new Error("Response lost")));
    add();
    type("1");
    send("v2");
    await screen.findByText("Response lost");
    refresh(listing(sentIn(onCreatePayment, 0)));
    click(/^Reload latest deal/);
    // Back on the first screen, with the form kept behind it. The typed sum is paid already: sent again under a new key
    // it would be a second payment.
    add();
    await waitFor(() => expect(amount()).toHaveValue("3"));
    expect(warning()).not.toBeInTheDocument();
    expect(screen.queryByText("Response lost")).not.toBeInTheDocument();
    send("v2");
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(2));
    expect(sentIn(onCreatePayment, 1)).toMatchObject({ amount: 3 });
    expect(sentIn(onCreatePayment, 1).idempotencyKey).not.toBe(sentIn(onCreatePayment, 0).idempotencyKey);
  });

  describe.each(["classic", "v2"] as const)("%s", (design) => {
    it.each([
      ["paid in full", { leadCount: 4, totalAgreedAmount: "8", totalPaidAmount: "8", outstandingAmount: "0",
        placements: [{ ...owing.placements[0], agreedPrice: "8" }] }],
      ["paid after more leads", { totalPaidAmount: "12", outstandingAmount: "0", payments: [...owing.payments!,
        { ...owing.payments![0], id: "pay-2", amount: "4" }] }],
      ["cancelled", { status: "CANCELLED" }],
      ["without finance", { financeSkipped: true }],
    ] as const)("offers no new receipt on a deal %s", (_, patch) => {
      open(design, patch as Partial<TelegramAdSale>);
      expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
      if (design === "v2") {
        click("Edit: Payment");
        expect(screen.queryByRole("button", { name: "One more payment" })).not.toBeInTheDocument();
      }
    });
  });
});
