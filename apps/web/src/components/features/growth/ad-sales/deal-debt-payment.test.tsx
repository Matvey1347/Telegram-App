import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account, TelegramChannel } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { SaleDetailsModal } from "./ad-sales-sale-details-modal";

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

function open(design: "classic" | "v2", patch: Partial<TelegramAdSale> = {}, onCreatePayment = vi.fn(async (...sent: unknown[]): Promise<void> => void sent)) {
  const sale = { ...owing, ...patch } as TelegramAdSale;
  const onSave = vi.fn(async () => undefined);
  const { unmount } = render(<AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="en">
    <QueryClientProvider client={new QueryClient()}><ToastProvider><SaleDetailsModal
      open sale={sale} onClose={vi.fn()} accounts={[{ id: "usd", name: "Card", currency: "USD", isActive: true }] as unknown as Account[]}
      channels={[{ id: "c", title: "Channel" }] as unknown as TelegramChannel[]} productsByChannelId={{ c: [] }}
      settings={undefined} rates={undefined} onSave={onSave} onAction={vi.fn(async () => undefined)}
      onDeletePayment={vi.fn(async () => undefined)} onCreatePayment={onCreatePayment}
    /></ToastProvider></QueryClientProvider>
  </I18nProvider></AppearanceProvider>);
  return { sale, onCreatePayment, onSave, unmount };
}

/** Closes the form, opens it minutes later and sends again: the server must get the very same request. */
async function repeatsTheSameRequest(onCreatePayment: ReturnType<typeof open>["onCreatePayment"]) {
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  vi.setSystemTime(Date.now() + 5 * 60_000);
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
  await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(2));
  expect(onCreatePayment.mock.calls[1][1]).toEqual(onCreatePayment.mock.calls[0][1]);
  expect((onCreatePayment.mock.calls[0][1] as { idempotencyKey: string }).idempotencyKey).toEqual(expect.any(String));
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => { vi.useRealTimers(); });

describe("paying the debt of a partly paid deal", () => {
  it.each(["classic", "v2"] as const)("records a second receipt for what is left and keeps the first (%s)", async (design) => {
    const { sale, onCreatePayment, onSave } = open(design);
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    // Only the new receipt is on screen: the recorded one cannot be rewritten by mistake.
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("4");
    fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(1));
    expect(onCreatePayment).toHaveBeenCalledWith(sale, expect.objectContaining({
      accountId: "usd", amount: 4, currency: "USD", allocations: [{ placementId: "p", amount: 4 }],
    }));
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each(["classic", "v2"] as const)("still edits the recorded receipt, and cancelling the new one closes it (%s)", (design) => {
    open(design);
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Amount (USD)")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit transaction" }));
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("8");
  });

  it.each(["classic", "v2"] as const)("cannot send the same money twice when the answer is slow or lost (%s)", async (design) => {
    let lose: (reason: Error) => void = () => undefined;
    const slow = vi.fn((...sent: unknown[]) => new Promise<void>((_, reject) => { void sent; lose = reject; }));
    const { onCreatePayment } = open(design, {}, slow);
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    // Closing or switching the block now would drop the form while its money is on the way.
    for (const name of ["Edit transaction", "Delete transaction", "Cancel", "Saving…"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    lose(new Error("Response lost"));
    expect(await screen.findByText("Response lost")).toBeInTheDocument();
    await repeatsTheSameRequest(onCreatePayment);
  });

  it.each(["classic", "v2"] as const)("repeats a part payment as it was sent after the whole card was closed mid-request (%s)", async (design) => {
    const { onCreatePayment, unmount } = open(design, {}, vi.fn((...sent: unknown[]) => new Promise<void>(() => void sent)));
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "1.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(1));
    unmount();
    vi.setSystemTime(Date.now() + 5 * 60_000);
    open(design, {}, onCreatePayment);
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("1.5");
    expect(screen.getByText(/will not be recorded twice/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(2));
    expect(onCreatePayment.mock.calls[1][1]).toEqual(onCreatePayment.mock.calls[0][1]);
  });

  it("starts a new payment once the deal lists the unanswered one, or the server refused it", async () => {
    const refused = vi.fn((...sent: unknown[]) => { void sent; return Promise.reject<void>(Object.assign(new Error("Refused"), { response: { status: 400 } })); });
    const first = open("v2", {}, refused);
    const key = (call: number) => (refused.mock.calls[call][1] as { idempotencyKey: string }).idempotencyKey;
    const send = () => fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    send();
    await screen.findByText("Refused");
    send();
    await waitFor(() => expect(refused).toHaveBeenCalledTimes(2));
    expect(key(1)).not.toBe(key(0));
    await screen.findByText("Refused");
    first.unmount();

    const lost = open("v2", {}, vi.fn((...sent: unknown[]) => { void sent; return Promise.reject<void>(new Error("Response lost")); }));
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "1" } });
    send();
    await screen.findByText("Response lost");
    lost.unmount();
    const sent = lost.onCreatePayment.mock.calls[0][1] as { idempotencyKey: string };
    const recorded = { ...owing.payments![0], id: "pay-2", amount: "1", idempotencyKey: sent.idempotencyKey, allocations: [] };
    open("v2", { totalPaidAmount: "9", outstandingAmount: "3", payments: [...owing.payments!, recorded] });
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("3");
    expect(screen.queryByText(/will not be recorded twice/)).not.toBeInTheDocument();
  });

  it.each([
    ["paid in full", { totalPaidAmount: "12", outstandingAmount: "0" }],
    ["cancelled", { status: "CANCELLED" }],
    ["without finance", { financeSkipped: true }],
  ] as const)("offers no new receipt on a deal %s", (_, patch) => {
    open("classic", patch as Partial<TelegramAdSale>);
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
  });
});
