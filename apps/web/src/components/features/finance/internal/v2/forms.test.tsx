import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render as renderPlain, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import ruCommon from "@/i18n/locales/ru/common";
import { currenciesApi, telegramChannelsApi, type Account, type ExchangeRate } from "@/lib/api";
import { FinanceDisplayProvider } from "@/providers/finance-display-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { RecordTransaction, RecordTransfer } from "./forms";

const accounts = ["Bank", "Wallet"].map(name => ({
  id: name, name, currency: "USD", isActive: true, isSystem: false, initialBalance: 0,
})) as Account[];
afterEach(() => vi.restoreAllMocks());

it("records an expense from the chosen account and category", async () => {
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  const submit = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}>
    <RecordTransaction open title="Expense" accounts={accounts} members={[]} initialType="expense"
      categories={[{ id: "food", name: "Food", type: "expense", isSystem: false }]}
      onSubmit={submit} onClose={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "16.25" } });
  fireEvent.click(screen.getByRole("button", { name: /Wallet/ }));
  fireEvent.click(screen.getByText("Food"));
  fireEvent.click(screen.getByText("Record expense"));
  await waitFor(() => expect(submit.mock.calls[0]?.[0]).toMatchObject({
    accountId: "Wallet", categoryId: "food", type: "expense", amount: 16.25,
  }));
});

it("tells a system category from a member's one that reads like its translation", () => {
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  const translated = ruCommon["money.categorySalary"];
  renderPlain(<I18nProvider initialLocale="ru" preloadedCatalogs={{ common: ruCommon }}><QueryClientProvider client={new QueryClient()}>
    <RecordTransaction open title="Expense" accounts={accounts} members={[]} initialType="expense" onSubmit={vi.fn()} onClose={vi.fn()}
      categories={[{ id: "system", name: "Salary", type: "expense", isSystem: true },
        { id: "own", name: translated, type: "expense", isSystem: false }]} />
  </QueryClientProvider></I18nProvider>);
  expect(screen.getByRole("button", { name: "Salary" })).toBeVisible();
  expect(screen.getAllByRole("button", { name: translated })).toHaveLength(1);
});

it("rejects a self-transfer, then defaults the received amount to the withdrawal", async () => {
  const submit = vi.fn();
  render(<RecordTransfer open accounts={accounts} onClose={vi.fn()} onSubmit={submit} />);
  fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "55" } });
  for (const button of screen.getAllByRole("button", { name: /Bank/ })) fireEvent.click(button);
  fireEvent.click(screen.getByText("Transfer", { selector: "button" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("different account");
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole("button", { name: /Wallet/ })[1]);
  fireEvent.click(screen.getByText("Transfer", { selector: "button" }));
  await waitFor(() => expect(submit.mock.calls[0]?.[0]).toMatchObject({
    fromAccountId: "Bank", toAccountId: "Wallet", fromAmount: 55, toAmount: 55,
  }));
});

it.each([
  { source: "manual override", toCurrency: "USD", toAmount: 100, entered: "149", expected: 149 },
  { source: "saved fee", toCurrency: "USD", toAmount: 98, entered: "", expected: 98 },
  { source: "currency conversion", toCurrency: "EUR", toAmount: 100, entered: "", expected: 100 },
])("preserves a $source when the withdrawal changes", async ({ toCurrency, toAmount, entered, expected }) => {
  const submit = vi.fn();
  const initial = { id: "move", fromAccountId: "Bank", toAccountId: "Wallet", fromAmount: 100,
    fromCurrency: "USD", toCurrency, toAmount, date: "2026-01-03" };
  render(<RecordTransfer open initial={initial} accounts={[accounts[0], { ...accounts[1], currency: toCurrency }]}
    onSubmit={submit} onClose={vi.fn()} />);
  const received = screen.getByRole("spinbutton", { name: "Received" });
  if (entered) fireEvent.change(received, { target: { value: entered } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), { target: { value: "150" } });
  expect(received).toHaveValue(expected);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(submit.mock.calls[0]?.[0]).toMatchObject({ fromAmount: 150, toAmount: expected }));
});

it("requires a new receipt when switching an automatic transfer to another currency", async () => {
  const submit = vi.fn();
  const euro = { ...accounts[1], name: "Travel", id: "euro", currency: "EUR" };
  render(<RecordTransfer open accounts={[...accounts, euro]} onSubmit={submit} onClose={vi.fn()} />);
  fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), { target: { value: "75" } });
  fireEvent.click(screen.getAllByRole("button", { name: /Bank/ })[0]);
  fireEvent.click(screen.getAllByRole("button", { name: /Wallet/ })[1]);
  const received = screen.getByRole("spinbutton", { name: "Received" });
  expect(received).toHaveValue(75);
  fireEvent.click(screen.getAllByRole("button", { name: /Travel/ })[1]);
  expect(received).toHaveValue(null);
  fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
});

it("starts a new record with the richest account and an ordinary category, amount empty", async () => {
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([{ id: "city", title: "City" }] as never);
  const submit = vi.fn();
  const [bank, wallet] = accounts;
  const form = (list: Account[]) => <QueryClientProvider client={client}>
    <RecordTransaction open title="Income" accounts={list} members={[]} initialType="income" onSubmit={submit} onClose={vi.fn()}
      categories={categories} />
  </QueryClientProvider>;
  const client = new QueryClient();
  const categories = [{ id: "inv", name: "Investment", key: "investment", type: "income" as const, isSystem: true },
    { id: "ads", name: "Ad Sales", key: "channel_advertising_revenue", type: "income" as const, isSystem: true }];
  // Accounts load after the window opens.
  const view = render(form([]));
  view.rerender(form([{ ...bank, balance: 5 }, { ...wallet, balance: 90 }]));
  expect(screen.getAllByRole("button", { name: /Wallet|Bank/ }).map(button => button.textContent)).toEqual(
    [expect.stringContaining("Wallet"), expect.stringContaining("Bank")]);
  expect(screen.getByRole("button", { name: /Wallet/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(null);
  fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), { target: { value: "40" } });
  fireEvent.click(await screen.findByRole("button", { name: "City" }));
  fireEvent.click(screen.getByText("Record income"));
  await waitFor(() => expect(submit.mock.calls[0]?.[0]).toMatchObject({
    accountId: "Wallet", categoryId: "ads", telegramChannelId: "city", amount: 40 }));
});

it("warns when the account holds less than is spent", () => {
  render(<RecordTransfer open accounts={[{ ...accounts[0], balance: 20 }, accounts[1]]} onSubmit={vi.fn()} onClose={vi.fn()} />);
  fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), { target: { value: "20" } });
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), { target: { value: "21" } });
  expect(screen.getByRole("status")).toHaveTextContent("Bank: 20 $");
});

it("keeps the zero a sum below one starts with and names the currency next to the sum", async () => {
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  const submit = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}>
    <RecordTransaction open title="Expense" accounts={[{ ...accounts[0], currency: "UAH" }]} members={[]} initialType="expense"
      categories={[{ id: "food", name: "Food", type: "expense", isSystem: false }]} onSubmit={submit} onClose={vi.fn()} />
  </QueryClientProvider>);
  const amount = screen.getByRole("spinbutton", { name: "Amount" });
  expect(amount).toHaveValue(null);
  for (const value of ["0", "0.5", "0.50"]) {
    fireEvent.change(amount, { target: { value } });
    expect((amount as HTMLInputElement).value).toBe(value);
  }
  expect(amount).toHaveAccessibleDescription("₴");
  fireEvent.click(screen.getByText("Record expense"));
  await waitFor(() => expect(submit.mock.calls[0]?.[0]).toMatchObject({ amount: 0.5 }));
});

it("names the currency of both sums of a transfer", () => {
  render(<RecordTransfer open accounts={[accounts[0], { ...accounts[1], currency: "UAH" }]} onSubmit={vi.fn()} onClose={vi.fn()} />);
  fireEvent.click(screen.getAllByRole("button", { name: /Bank/ })[0]);
  fireEvent.click(screen.getAllByRole("button", { name: /Wallet/ })[1]);
  for (const [name, symbol] of [["Amount", "$"], ["Received", "₴"]]) {
    const input = screen.getByRole("spinbutton", { name });
    fireEvent.change(input, { target: { value: "7" } });
    expect(input).toHaveAccessibleDescription(symbol);
  }
});

const mixed = [{ ...accounts[0], currency: "UAH", balance: 1000 }, { ...accounts[1], balance: 100 }];
const withRates = (rates: Partial<ExchangeRate>[]) => {
  vi.spyOn(currenciesApi, "listLatestRates").mockResolvedValue(rates as ExchangeRate[]);
  render(<QueryClientProvider client={new QueryClient()}>
    <FinanceDisplayProvider workspaceId="w" primaryCurrency="UAH" canChoose loadRates>
      <RecordTransfer open accounts={mixed} onSubmit={vi.fn()} onClose={vi.fn()} />
    </FinanceDisplayProvider>
  </QueryClientProvider>);
};
const names = () => screen.getAllByRole("button", { name: /Bank|Wallet/ }).map(button => /Bank|Wallet/.exec(button.textContent!)![0]);

it("compares balances of different currencies by the rate", async () => {
  withRates([{ baseCurrency: "USD", targetCurrency: "UAH", rate: 41 }]);
  await waitFor(() => expect(names()).toEqual(["Wallet", "Bank", "Wallet", "Bank"]));
  expect(screen.getAllByRole("button", { name: /Wallet/ })[0]).toHaveAttribute("aria-pressed", "true");
  expect(screen.getAllByRole("button", { name: /Bank/ })[1]).toHaveAttribute("aria-pressed", "true");
});

it("does not guess the richest account without a rate", async () => {
  withRates([]);
  await waitFor(() => expect(currenciesApi.listLatestRates).toHaveBeenCalled());
  expect(names()).toEqual(["Bank", "Wallet", "Bank", "Wallet"]);
  for (const button of screen.getAllByRole("button", { name: /Bank|Wallet/ })) expect(button).toHaveAttribute("aria-pressed", "false");
});
