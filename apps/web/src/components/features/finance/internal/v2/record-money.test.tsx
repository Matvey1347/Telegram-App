import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { telegramChannelsApi, type Account } from "@/lib/api";
import { RecordMoney } from "./record-money";

const accounts = ["Bank", "Wallet", "Euro"].map(name => ({
  id: name, name, currency: name === "Euro" ? "EUR" : "USD", isActive: true, isSystem: false, initialBalance: 0,
})) as Account[];
const categories = [
  { id: "food", name: "Food", type: "expense" as const, isSystem: false },
  { id: "gift", name: "Gift", type: "income" as const, isSystem: false },
];
const submit = vi.fn();
beforeEach(() => {
  submit.mockClear();
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  const client = new QueryClient();
  const ui = (loaded?: typeof categories) => <QueryClientProvider client={client}>
    <RecordMoney open accounts={accounts} members={[]} categories={loaded} onSubmit={submit} onClose={vi.fn()} />
  </QueryClientProvider>;
  const { rerender } = render(ui());
  // The window opens before the categories arrive, with an empty amount instead of 0.
  expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(null);
  type("Amount", "7");
  rerender(ui(categories));
});
const tab = (name: string) => fireEvent.click(group("What to record").getByRole("button", { name }));
const type = (name: string, value: string) => fireEvent.change(screen.getByRole("spinbutton", { name }), { target: { value } });
// A labelled fieldset holds a group with the same name.
const group = (name: string) => within(screen.getAllByRole("group", { name })[0]);
const pressed = (name: string) => group(name).queryByRole("button", { pressed: true })?.textContent;

it("keeps an amount typed before the categories arrived", () => {
  expect(screen.getByText("Food")).toBeInTheDocument();
  expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(7);
});

it("opens on an expense and keeps the amount, account and note on every tab", async () => {
  expect(screen.getByRole("dialog", { name: "Finance" })).toBeInTheDocument();
  expect(pressed("What to record")).toBe("Expense");
  type("Amount", "16.25");
  fireEvent.click(screen.getByRole("button", { name: /Wallet/ }));
  fireEvent.click(screen.getByText("Food"));
  fireEvent.change(screen.getByPlaceholderText("Description"), { target: { value: "Lunch" } });

  tab("Transfer");
  expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(16.25);
  expect(pressed("From account")).toContain("Wallet");
  expect(screen.getByPlaceholderText("Description")).toHaveValue("Lunch");
  type("Amount", "20");
  fireEvent.click(group("To account").getByRole("button", { name: /Bank/ }));

  tab("Expense");
  expect(screen.getByRole("button", { name: "Food" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Record expense" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith("transaction", expect.objectContaining({
    type: "expense", amount: 20, accountId: "Wallet", categoryId: "food", description: "Lunch",
  })));
});

it("records an income without the expense's category, and a transfer into the income's account", async () => {
  type("Amount", "50");
  fireEvent.click(screen.getByText("Food"));
  tab("Income");
  expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(50);
  fireEvent.click(screen.getByRole("button", { name: /Bank/ }));
  fireEvent.click(screen.getByRole("button", { name: "Record income" }));
  // An income starts with its own first category, never with the one left on the expense.
  await waitFor(() => expect(submit).toHaveBeenCalledWith("transaction", expect.objectContaining({
    type: "income", amount: 50, accountId: "Bank", categoryId: "gift",
  })));

  tab("Transfer");
  expect(pressed("To account")).toContain("Bank");
  fireEvent.click(group("From account").getByRole("button", { name: /Wallet/ }));
  fireEvent.click(screen.getAllByRole("button", { name: "Transfer" }).at(-1)!);
  await waitFor(() => expect(submit).toHaveBeenCalledWith("transfer", expect.objectContaining({
    fromAccountId: "Wallet", toAccountId: "Bank", fromAmount: 50, toAmount: 50,
  })));
});

it("keeps a received amount the member typed, but not one the form filled in", () => {
  type("Amount", "10");
  tab("Transfer");
  type("Received", "9");
  tab("Income");
  tab("Transfer");
  expect(screen.getByRole("spinbutton", { name: "Received" })).toHaveValue(9);
});

it.each([
  ["Expense", "Income", "From account", "Record expense", "expense"],
  ["Income", "Expense", "To account", "Record income", "income"],
])("keeps the selected account after %s → %s → Transfer and back", async (first, other, accountGroup, action, kind) => {
  if (first === "Income") tab(first);
  type("Amount", "12.5");
  fireEvent.click(screen.getByRole("button", { name: /Wallet/ }));
  const day = new Date().getDate() === 15 ? "16" : "15";
  fireEvent.click(screen.getByText(/^\d\d\.\d\d\.\d{4}$/));
  fireEvent.click(screen.getByRole("button", { name: day }));
  fireEvent.change(screen.getByPlaceholderText("Description"), { target: { value: "Test note" } });

  tab(other);
  tab("Transfer");
  tab(first);
  expect(pressed(accountGroup)).toContain("Wallet");
  expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(12.5);
  expect(screen.getByPlaceholderText("Description")).toHaveValue("Test note");
  fireEvent.click(screen.getByRole("button", { name: action }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith("transaction", expect.objectContaining({
    type: kind, accountId: "Wallet", amount: 12.5, description: "Test note", date: expect.stringMatching(new RegExp(`-${day}$`)),
  })));
});

it("keeps the automatic destination when returning to a transfer", () => {
  tab("Transfer");
  expect(pressed("To account")).toContain("Wallet");
  fireEvent.click(group("From account").getByRole("button", { name: /Euro/ }));
  tab("Income");
  tab("Transfer");
  expect(pressed("From account")).toContain("Euro");
  expect(pressed("To account")).toContain("Wallet");
});

it("keeps an automatic transfer destination paired with the received foreign currency amount", async () => {
  tab("Transfer");
  fireEvent.click(group("From account").getByRole("button", { name: /Euro/ }));
  type("Amount", "100");
  type("Received", "90");
  tab("Income");
  expect(pressed("To account")).toContain("Wallet");
  expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(90);
  fireEvent.click(screen.getByRole("button", { name: "Record income" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith("transaction", expect.objectContaining({ accountId: "Wallet", amount: 90 })));
});

it("keeps the amount paired with the manually selected account when the other transfer side was automatic", () => {
  tab("Income");
  fireEvent.click(screen.getByRole("button", { name: /Wallet/ }));
  tab("Transfer");
  type("Amount", "100");
  type("Received", "90");
  tab("Expense");
  expect(pressed("From account")).toContain("Wallet");
  expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(90);
});

it("keeps the first foreign-currency income on the received side", () => {
  type("Amount", "");
  tab("Transfer");
  tab("Income");
  fireEvent.click(screen.getByRole("button", { name: /Euro/ }));
  type("Amount", "90");
  tab("Transfer");
  expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(null);
  expect(screen.getByRole("spinbutton", { name: "Received" })).toHaveValue(90);
});

describe("a transfer between currencies", () => {
  const amount = (name: string) => screen.getByRole("spinbutton", { name });
  const save = () => fireEvent.click(screen.getAllByRole("button", { name: "Transfer" }).at(-1)!);
  const sent = (value: object) => waitFor(() => expect(submit).toHaveBeenCalledWith("transfer", expect.objectContaining(value)));
  // Any day of this month but today.
  const day = new Date().getDate() === 15 ? "16" : "15";
  const typed = { fromAccountId: "Wallet", toAccountId: "Euro", fromAmount: 100, toAmount: 90, date: expect.stringMatching(new RegExp(`-${day}$`)), description: "Exchange" };
  beforeEach(() => {
    tab("Transfer");
    type("Amount", "100");
    fireEvent.click(group("From account").getByRole("button", { name: /Wallet/ }));
    fireEvent.click(group("To account").getByRole("button", { name: /Euro/ }));
    type("Received", "90");
    fireEvent.click(screen.getByText(/^\d\d\.\d\d\.\d{4}$/));
    fireEvent.click(screen.getByRole("button", { name: day }));
    fireEvent.change(screen.getByPlaceholderText("Description"), { target: { value: typed.description } });
  });

  it.each(["Income", "Expense", "Income, Expense", "Expense, Income"])("comes back unchanged through %s", async (tabs) => {
    for (const name of [...tabs.split(", "), "Transfer"]) tab(name);
    expect(amount("Amount")).toHaveValue(100);
    expect(amount("Received")).toHaveValue(90);
    expect(pressed("From account")).toContain("Wallet");
    expect(pressed("To account")).toContain("Euro");
    save();
    await sent(typed);
  });

  it("shows each tab its own side", () => {
    tab("Income");
    expect(amount("Amount")).toHaveValue(90);
    expect(pressed("To account")).toContain("Euro");
    tab("Expense");
    expect(amount("Amount")).toHaveValue(100);
    expect(pressed("From account")).toContain("Wallet");
  });

  it("takes a change on Income as received and one on Expense as sent", async () => {
    tab("Income");
    type("Amount", "85");
    tab("Expense");
    type("Amount", "95");
    fireEvent.click(screen.getByRole("button", { name: /Bank/ }));
    tab("Transfer");
    save();
    await sent({ ...typed, fromAccountId: "Bank", fromAmount: 95, toAmount: 85 });
  });

  it.each([["Income", "90", "Expense", "100"], ["Expense", "100", "Income", "90"]])("puts first amounts typed on %s and the other tab on their own sides", async (first, firstAmount, second, secondAmount) => {
    type("Amount", "");
    type("Received", "");
    tab(first);
    type("Amount", firstAmount);
    tab(second);
    type("Amount", secondAmount);
    tab("Transfer");
    save();
    await sent(typed);
  });

  it("does not turn a received amount typed first into the sent one", () => {
    type("Amount", "");
    tab("Income");
    tab("Transfer");
    expect(amount("Amount")).toHaveValue(null);
    expect(amount("Received")).toHaveValue(90);
  });
});
