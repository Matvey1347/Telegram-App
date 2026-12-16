import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { AccountModal, CategoryModal, TransferModal } from "./finance-overview-modals";
import { LinkedAdSaleTransactionModal } from "./linked-ad-sale-transaction";
import { InternalTransactionModal } from "./transaction-modal";

vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: () => null }));

const noop = () => undefined;
const noAccounts: never[] = [];
const modals: Array<[string, (saving: boolean) => ReactElement]> = [
  ["account", (saving) => <AccountModal open currencies={["USD"]} saving={saving} onClose={noop} onSubmit={noop} />],
  ["category", (saving) => <CategoryModal open initialType="expense" saving={saving} onClose={noop} onSubmit={noop} />],
  ["transfer", (saving) => <TransferModal open accounts={noAccounts} saving={saving} onClose={noop} onSubmit={noop} />],
  ["transaction", (saving) => (
    <InternalTransactionModal open title="Create transaction" accounts={[]} members={[]} saving={saving} onClose={noop} onSubmit={noop} />
  )],
];

function renderWithClient(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (element: ReactElement) => <QueryClientProvider client={client}>{element}</QueryClientProvider>;
  const result = render(view(ui));
  return { rerender: (next: ReactElement) => result.rerender(view(next)) };
}

describe.each(modals)("%s modal save state", (_name, build) => {
  it("shows the body loader with a disabled footer while saving, no Processing text", () => {
    vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
    renderWithClient(build(true));
    expect(document.querySelector("[data-modal-loader]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.queryByText(/^Processing/)).toBeNull();
  });

  it("keeps the window open with typed data and no loader after a failed save", () => {
    vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
    const view = renderWithClient(build(false));
    const field = document.querySelector<HTMLInputElement>('input[name="name"], input[name="description"]');
    expect(field).not.toBeNull();
    fireEvent.change(field!, { target: { value: "Keep me" } });
    view.rerender(build(true));
    view.rerender(build(false));
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(field).toHaveValue("Keep me");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});

describe("linked ad sale transaction modal save state", () => {
  it("shows the loader and disables the footer while saving", () => {
    const transaction = {
      id: "t", accountId: "a", type: "income", amount: 5, currency: "USD", exchangeRateToPrimary: 1,
      amountInPrimaryCurrency: 5, category: "Revenue", description: "Invoice", date: "2026-12-01T00:00:00.000Z",
      adSalePayment: {
        id: "p", updatedAt: "2026-12-01T00:00:00.000Z", saleId: "s", saleTitle: "Deal", paidAt: "2026-12-01T00:00:00.000Z",
        status: "ACTIVE", kind: "payment", allocations: [], unallocatedAmount: 0, externalCashDateRecognition: false,
      },
    } as never;
    render(<LinkedAdSaleTransactionModal transaction={transaction} saving onClose={noop} onSubmit={noop} />);
    expect(document.querySelector("[data-modal-loader]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});
