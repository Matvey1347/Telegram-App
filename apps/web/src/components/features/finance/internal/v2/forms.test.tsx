import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render as renderPlain, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import ruCommon from "@/i18n/locales/ru/common";
import { currenciesApi, telegramChannelsApi, type Account, type ExchangeRate, type Transaction } from "@/lib/api";
import { FinanceDisplayProvider } from "@/providers/finance-display-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { RecordTransaction, RecordTransfer } from "./forms";

const field = (name: string | RegExp) => screen.getByRole("button", { name });
function choose(account: string, label: string | RegExp = /^(From|To) account$/) {
  fireEvent.click(field(label));
  fireEvent.click(screen.getByRole("option", { name: new RegExp(account) }));
}

const accounts = ["Bank", "Wallet"].map(name => ({
  id: name, name, currency: "USD", isActive: true, isSystem: false, initialBalance: 0,
})) as Account[];
afterEach(() => vi.restoreAllMocks());

it("records an expense from the chosen account and category", async () => {
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  const submit = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}>
    <RecordTransaction open title="Expense" accounts={accounts} members={[]} initialType="expense"
      categories={[
        { id: "travel", name: "Travel", type: "expense", isSystem: false },
        { id: "food", name: "Food", type: "expense", isSystem: false, iconPresentation: { type: "unicode", value: "🍲" } },
        { id: "gift", name: "Gift", type: "income", isSystem: false },
      ]}
      onSubmit={submit} onClose={vi.fn()} />
  </QueryClientProvider>);
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "16.25" } });
  choose("Wallet");
  fireEvent.click(field("Spent on"));
  expect(screen.queryByRole("option", { name: /Gift/ })).toBeNull();
  const food = screen.getByRole("option", { name: /Food/ });
  expect(food).toHaveTextContent("🍲");
  fireEvent.click(food);
  expect(field("Spent on")).toHaveTextContent(/🍲.*Food/);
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
  fireEvent.click(field("На что"));
  expect(screen.getByRole("option", { name: /Salary/ })).toBeVisible();
  expect(screen.getAllByRole("option", { name: new RegExp(translated) })).toHaveLength(1);
});

it("retains the saved income category, account, amount and details when editing", async () => {
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  const submit = vi.fn();
  const gift = { id: "gift", name: "Gift", type: "income" as const, isSystem: false };
  const initial: Transaction = {
    id: "income", type: "income", accountId: "Wallet", currency: "USD", amount: 25,
    date: "2026-01-03T12:00:00", description: "January", category: "Gift", categoryId: gift.id,
    amountInPrimaryCurrency: 25, exchangeRateToPrimary: 1,
  };
  render(<QueryClientProvider client={new QueryClient()}>
    <RecordTransaction open accounts={accounts} members={[]} initial={initial}
      categories={[{ ...gift, id: "other", name: "Other income" }, gift]}
      onSubmit={submit} onClose={vi.fn()} />
  </QueryClientProvider>);
  expect(field("For what")).toHaveTextContent("Gift");
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    type: "income", categoryId: "gift", accountId: "Wallet", amount: 25, description: "January", date: "2026-01-03",
  })));
});

it("rejects a self-transfer, then defaults the received amount to the withdrawal", async () => {
  const submit = vi.fn();
  render(<RecordTransfer open accounts={accounts} onClose={vi.fn()} onSubmit={submit} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "55" } });
  choose("Bank", "To account");
  fireEvent.click(screen.getByText("Transfer", { selector: "button" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("different account");
  expect(submit).not.toHaveBeenCalled();
  choose("Wallet", "To account");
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
  const received = screen.getByRole("textbox", { name: "Received" });
  if (entered) fireEvent.change(received, { target: { value: entered } });
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "150" } });
  expect(received).toHaveValue(String(expected));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(submit.mock.calls[0]?.[0]).toMatchObject({ fromAmount: 150, toAmount: expected }));
});

it("requires a new receipt when switching an automatic transfer to another currency", async () => {
  const submit = vi.fn();
  const euro = { ...accounts[1], name: "Travel", id: "euro", currency: "EUR" };
  render(<RecordTransfer open accounts={[...accounts, euro]} onSubmit={submit} onClose={vi.fn()} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "75" } });
  choose("Bank", "From account");
  choose("Wallet", "To account");
  const received = screen.getByRole("textbox", { name: "Received" });
  expect(received).toHaveValue("75");
  choose("Travel", "To account");
  expect(field("To account")).toHaveTextContent("Travel");
  expect(screen.getByRole("textbox", { name: "Received" })).toHaveValue("");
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
  expect(field("To account")).toHaveTextContent("Wallet");
  expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("");
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "40" } });
  fireEvent.click(await screen.findByRole("button", { name: "City" }));
  fireEvent.click(screen.getByText("Record income"));
  await waitFor(() => expect(submit.mock.calls[0]?.[0]).toMatchObject({
    accountId: "Wallet", categoryId: "ads", telegramChannelId: "city", amount: 40 }));
});

it("warns when the account holds less than is spent", () => {
  render(<RecordTransfer open accounts={[{ ...accounts[0], balance: 20 }, accounts[1]]} onSubmit={vi.fn()} onClose={vi.fn()} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "20" } });
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Amount" }), { target: { value: "21" } });
  expect(screen.getByRole("status")).toHaveTextContent("Bank: 20 $");
});

it("keeps the zero a sum below one starts with and names the currency next to the sum", async () => {
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  const submit = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}>
    <RecordTransaction open title="Expense" accounts={[{ ...accounts[0], currency: "UAH" }]} members={[]} initialType="expense"
      categories={[{ id: "food", name: "Food", type: "expense", isSystem: false }]} onSubmit={submit} onClose={vi.fn()} />
  </QueryClientProvider>);
  const amount = screen.getByRole("textbox", { name: "Amount" });
  expect(amount).toHaveValue("");
  for (const value of ["0", "0.5", "0.50"]) {
    fireEvent.change(amount, { target: { value } });
    expect((amount as HTMLInputElement).value).toBe(value);
  }
  expect(amount).toHaveAccessibleDescription("₴");
  fireEvent.click(screen.getByText("Record expense"));
  await waitFor(() => expect(submit.mock.calls[0]?.[0]).toMatchObject({ amount: 0.5 }));
});

it("accepts a decimal amount beginning with the separator", () => {
  render(<RecordTransfer open accounts={accounts} onSubmit={vi.fn()} onClose={vi.fn()} />);
  const amount = screen.getByRole("textbox", { name: "Amount" });
  expect(amount).toHaveAttribute("inputmode", "decimal");
  fireEvent.change(amount, { target: { value: "." } });
  expect(amount).toHaveValue(".");
  fireEvent.change(amount, { target: { value: ".5" } });
  expect(amount).toHaveValue(".5");
  expect(screen.getByRole("textbox", { name: "Received" })).toHaveValue("0.5");
});

it("submits a leading decimal comma and the automatic receipt in Russian", async () => {
  const submit = vi.fn();
  renderPlain(<I18nProvider initialLocale="ru" preloadedCatalogs={{ common: ruCommon }}>
    <RecordTransfer open accounts={accounts} onSubmit={submit} onClose={vi.fn()} />
  </I18nProvider>);
  const [sent, received] = screen.getAllByRole("textbox", { name: /Сумма|Сколько пришло/ });
  expect(sent).toHaveAttribute("inputmode", "decimal");
  fireEvent.change(sent, { target: { value: "," } });
  expect(sent).toHaveValue(",");
  fireEvent.change(sent, { target: { value: ",5" } });
  expect(sent).toHaveValue(",5");
  expect(received).toHaveValue("0,5");
  fireEvent.click(screen.getByRole("button", { name: "Перевести" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ fromAmount: 0.5, toAmount: 0.5 })));
});

it("names the currency of both sums of a transfer", () => {
  render(<RecordTransfer open accounts={[accounts[0], { ...accounts[1], currency: "UAH" }]} onSubmit={vi.fn()} onClose={vi.fn()} />);
  choose("Bank", "From account");
  choose("Wallet", "To account");
  for (const [name, symbol] of [["Amount", "$"], ["Received", "₴"]]) {
    const input = screen.getByRole("textbox", { name });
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
it("compares balances of different currencies by the rate", async () => {
  withRates([{ baseCurrency: "USD", targetCurrency: "UAH", rate: 41 }]);
  await waitFor(() => expect(field("From account")).toHaveTextContent("Wallet"));
  expect(field("To account")).toHaveTextContent("Bank");
  fireEvent.click(field("From account"));
  expect(screen.getAllByRole("option")[0]).toHaveTextContent("Wallet");
});

it("does not guess the richest account without a rate", async () => {
  withRates([]);
  await waitFor(() => expect(currenciesApi.listLatestRates).toHaveBeenCalled());
  for (const label of ["From account", "To account"]) expect(field(label)).not.toHaveTextContent(/Bank|Wallet/);
  fireEvent.click(field("From account"));
  expect(screen.getAllByRole("option")[0]).toHaveTextContent("Bank");
  expect(screen.queryByRole("option", { selected: true })).toBeNull();
});

it.each(["37.25", "37,25"])("uses one decimal separator for both transfer amounts entered as %s", async value => {
  const submit = vi.fn();
  renderPlain(<I18nProvider initialLocale="ru" preloadedCatalogs={{ common: ruCommon }}>
    <RecordTransfer open accounts={accounts} onSubmit={submit} onClose={vi.fn()} />
  </I18nProvider>);
  const [sent, received] = screen.getAllByRole("textbox", { name: /Сумма|Сколько пришло/ });
  fireEvent.change(sent, { target: { value } });
  expect(sent).toHaveValue("37,25");
  expect(received).toHaveValue("37,25");
  fireEvent.click(screen.getByRole("button", { name: "Перевести" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ fromAmount: 37.25, toAmount: 37.25 })));
});
