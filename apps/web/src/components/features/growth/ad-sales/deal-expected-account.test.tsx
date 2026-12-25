import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TelegramAdSale } from "@telegram-system/shared";
import { expect, it, vi } from "vitest";
import type { Account } from "@/lib/api";
import { DealFinanceTransaction } from "./deal-finance-transaction";

// The list itself is tested elsewhere: here it is a plain select.
vi.mock("@/components/ui/custom-select", () => ({
  CustomSelect: ({ value, onChange, options, ariaLabel }: { value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; ariaLabel?: string }) =>
    <select aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>,
}));

const account = (id: string, name: string, patch: Partial<Account> = {}) => ({ id, name, currency: "UAH", isActive: true, ...patch }) as Account;
const accounts = [account("main", "Main"), account("cash", "Cash"), account("old", "Archived", { isActive: false }), account("usd", "Dollars", { currency: "USD" })];
const sale = { id: "sale-1", settlementCurrency: "UAH", totalAgreedAmount: "400", outstandingAmount: "400", placements: [] } as unknown as TelegramAdSale;

function renderFinance(value: string | null, patch: Partial<Parameters<typeof DealFinanceTransaction>[0]> = {}) {
  const onChange = vi.fn(), onCreatePayment = vi.fn().mockResolvedValue(undefined);
  render(<DealFinanceTransaction sale={sale} payments={[]} accounts={accounts} open onToggle={vi.fn()} onPayment={vi.fn()}
    onCreatePayment={onCreatePayment} channelTitles={new Map()} expectedAccount={{ value, onChange }} {...patch} />);
  return { onChange, onCreatePayment };
}
const expected = () => screen.getByRole<HTMLSelectElement>("combobox", { name: /expected account/i });
const paymentAccount = () => screen.getAllByRole<HTMLSelectElement>("combobox").find(select => !select.getAttribute("aria-label"))!;
const shown = (select: HTMLSelectElement) => select.selectedOptions[0]?.textContent;

it("shows the account an unpaid deal expects its money on, and lets it be changed or cleared", async () => {
  const user = userEvent.setup(), { onChange } = renderFinance("cash");
  expect(shown(expected())).toContain("Cash");
  // Only accounts a payment can be recorded on are offered.
  expect([...expected().options].map(option => option.textContent)).toEqual(["Not chosen", "Main (UAH)", "Cash (UAH)"]);
  await user.selectOptions(expected(), "main");
  expect(onChange).toHaveBeenLastCalledWith("main");
  await user.selectOptions(expected(), "");
  expect(onChange).toHaveBeenLastCalledWith(null);
});

it("starts the payment form with the expected account", async () => {
  const user = userEvent.setup(), { onCreatePayment } = renderFinance("cash");
  expect(shown(paymentAccount())).toContain("Cash");
  await user.click(screen.getByRole("button", { name: "Create transaction" }));
  expect(onCreatePayment).toHaveBeenCalledOnce();
  expect(onCreatePayment.mock.calls[0][0]).toMatchObject({ accountId: "cash", amount: 400 });
});

it.each([["archived", "old"], ["in another currency", "usd"], ["deleted", "gone"], ["not chosen", null]])(
  "does not break on an expected account that is %s: the form starts with the first usable one", (_name, id) => {
    renderFinance(id);
    expect(shown(expected())).toBe("Not chosen");
    expect(shown(paymentAccount())).toContain("Main");
  });

it("does not offer an expected account once a payment exists, or for a free deal", () => {
  const payment = { id: "p", accountId: "main", amount: "400", currency: "UAH", paidDate: "2026-06-15", paidTime: "10:00", notes: "" };
  renderFinance("cash", { payments: [payment] });
  expect(screen.queryByRole("combobox", { name: /expected account/i })).toBeNull();
  renderFinance("cash", { freeDeal: true, onFreeDeal: vi.fn() });
  expect(screen.queryByRole("combobox", { name: /expected account/i })).toBeNull();
});
