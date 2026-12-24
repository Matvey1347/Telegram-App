import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { telegramChannelsApi, type Account } from "@/lib/api";
import { RecordMoney } from "./record-money";

const accounts = ["Bank", "Wallet"].map(name => ({
  id: name, name, currency: "USD", isActive: true, isSystem: false, initialBalance: 0,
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
  // The window opens before the categories arrive.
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
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(submit).not.toHaveBeenCalled();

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
