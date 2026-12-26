import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { telegramChannelsApi, type Account } from "@/lib/api";
import { RecordMoney } from "./record-money";

const accounts = ["Bank", "Wallet"].map(id => ({ id, name: id, currency: "USD", isActive: true })) as Account[];
const click = (name: string) => fireEvent.click(screen.getByText(name, { selector: "button" }));
const amount = () => screen.getByRole("textbox", { name: "Amount" });
const close = vi.fn();
function open(submit = vi.fn()) {
  return render(<QueryClientProvider client={new QueryClient()}>
    <RecordMoney open accounts={accounts} categories={[]} members={[]} onSubmit={submit} onClose={close} />
  </QueryClientProvider>);
}

beforeEach(() => {
  localStorage.clear();
  close.mockClear();
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
});

it("closes without asking for automatic defaults", () => {
  open();
  click("Cancel");
  expect(close).toHaveBeenCalledOnce();
});

it.each(["Expense", "Income", "Transfer"])("keeps, resumes and discards a %s draft", kind => {
  const first = open();
  if (kind !== "Expense") fireEvent.click(screen.getAllByRole("button", { name: kind })[0]);
  fireEvent.change(amount(), { target: { value: "16.25" } });
  click("Cancel");
  expect(close).not.toHaveBeenCalled();
  click("Continue editing");
  expect(amount()).toHaveValue("16.25");
  click("Cancel");
  click("Save draft");
  expect(close).toHaveBeenCalledOnce();
  first.unmount();
  const second = open();
  fireEvent.click(screen.getByRole("button", { name: /Continue draft/ }));
  expect(screen.getByRole("button", { name: kind, pressed: true })).toBeVisible();
  expect(amount()).toHaveValue("16.25");
  click("Cancel");
  click("Delete draft");
  second.unmount();
  open();
  expect(amount()).toHaveValue("");
});


it.each([true, false])("clears a transfer only on successful submit (success=%s)", async success => {
  const submit = vi.fn().mockResolvedValue(success);
  const first = open(submit);
  fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
  fireEvent.change(amount(), { target: { value: "25" } });
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Transfer" }).at(-1)!); });
  expect(submit).toHaveBeenCalledOnce();
  first.unmount();
  open();
  if (success) expect(amount()).toHaveValue("");
  else expect(screen.getByRole("button", { name: /Continue draft/ })).toBeVisible();
});

it("resumes on the last tab after carrying the expense across", () => {
  const first = open();
  fireEvent.change(amount(), { target: { value: "12" } });
  fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
  click("Cancel");
  click("Save draft");
  first.unmount();
  open();
  fireEvent.click(screen.getByRole("button", { name: /Continue draft/ }));
  expect(screen.getByRole("textbox", { name: "Received" })).toHaveValue("12");
});

const food = { id: "food", type: "expense" as const, name: "Food", isSystem: false };
const other = { ...food, id: "other", name: "Other" };
const button = (name: string) => screen.getByRole("button", { name });
function restore(kind: "Expense" | "Transfer", retry?: () => void) {
  const submit = vi.fn();
  const client = new QueryClient();
  const form = (list?: Account[], categories?: typeof food[]) => <QueryClientProvider client={client}>
    <RecordMoney open accounts={list ?? []} accountsReady={!!list} retryAccounts={list ? undefined : retry} categories={categories}
      members={[]} onSubmit={submit} onClose={close} />
  </QueryClientProvider>;
  const first = render(form(accounts, [food]));
  if (kind === "Transfer") fireEvent.click(button("Transfer"));
  fireEvent.change(amount(), { target: { value: "16" } });
  click("Cancel");
  click("Save draft");
  first.unmount();
  const { rerender } = render(form());
  fireEvent.click(screen.getByRole("button", { name: /Continue draft/ }));
  return { submit, load: (list: Account[], categories = [food]) => rerender(form(list, categories)),
    save: () => act(async () => { fireEvent.click(kind === "Transfer" ?
      screen.getAllByRole("button", { name: "Transfer" }).at(-1)! : button("Record expense")); }) };
}

it.each([
  ["Expense", "From account", 0], ["Transfer", "From account", 0], ["Transfer", "To account", 1],
] as const)("requires a new %s %s when its account was archived", async (kind, label, index) => {
  const { submit, load, save } = restore(kind);
  const replacement = { ...accounts[0], id: "new", name: "New" };
  load([...accounts.map((a, i) => ({ ...a, isActive: i !== index })), replacement]);
  expect(button(label)).not.toHaveTextContent(/Bank|Wallet|New/);
  expect(screen.getByText("Choose an available account")).toBeVisible();
  await save();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(button(label));
  fireEvent.click(screen.getByRole("option", { name: /New/ }));
  await save();
  expect(submit).toHaveBeenCalledOnce();
});

it("requires a replacement for a deleted expense category", async () => {
  const { submit, load, save } = restore("Expense");
  load(accounts, [other]);
  expect(button("Spent on")).not.toHaveTextContent("Other");
  expect(screen.getByText("Choose a category")).toBeVisible();
  await save();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(button("Spent on"));
  const option = screen.getByRole("option", { name: /Other/ });
  expect(option).toHaveAttribute("aria-selected", "false");
  fireEvent.click(option);
  await save();
  expect(submit).toHaveBeenCalledWith("transaction", expect.objectContaining({ categoryId: "other" }));
});

it("keeps the saved account and category until the full lists arrive", async () => {
  const { submit, load, save } = restore("Expense");
  await save();
  expect(submit).not.toHaveBeenCalled();
  load([...accounts].reverse(), [other, food]);
  await save();
  expect(submit).toHaveBeenCalledWith("transaction", expect.objectContaining({ categoryId: "food", accountId: "Bank" }));
});

it("waits for both transfer accounts and preserves their direction", async () => {
  const { submit, load, save } = restore("Transfer");
  await save();
  expect(submit).not.toHaveBeenCalled();
  load([...accounts].reverse());
  await save();
  expect(submit).toHaveBeenCalledWith("transfer", expect.objectContaining({ fromAccountId: "Bank", toAccountId: "Wallet" }));
});

const extra = { ...accounts[0], id: "extra", name: "Extra" };
const expense = { kind: "transaction", item: { id: "tx", type: "expense", date: "2026-01-03", amount: 10,
  currency: "USD", exchangeRateToPrimary: 1, amountInPrimaryCurrency: 10, accountId: "Bank", account: accounts[0],
  category: "Food", categoryId: "food", categoryRef: food } } as const;
const move = { kind: "transfer", item: { id: "move", date: "2026-01-03", fromAmount: 10, toAmount: 10,
  fromAccountId: "Bank", toAccountId: "Wallet", fromCurrency: "USD", toCurrency: "USD",
  fromAccount: accounts[0], toAccount: accounts[1] } } as const;

function resumeEdit(editor: typeof expense | typeof move, change: () => void) {
  const submit = vi.fn();
  const view = (archived: boolean) => <QueryClientProvider client={new QueryClient()}>
    <RecordMoney open editor={editor} accounts={[...accounts, extra].map(a => ({ ...a, isActive: !archived }))}
      categories={archived ? [] : [food, other]} members={[]} onSubmit={submit} onClose={close} />
  </QueryClientProvider>;
  const first = render(view(false));
  change();
  click("Cancel");
  click("Save draft");
  first.unmount();
  render(view(true));
  fireEvent.click(screen.getByRole("button", { name: /Continue draft/ }));
  return submit;
}

it.each([[expense, "From account"], [move, "From account"], [move, "To account"]] as const)(
  "rejects a newly archived replacement in an edit (case %#)", async (editor, field) => {
    const submit = resumeEdit(editor, () => {
      fireEvent.click(button(field));
      fireEvent.click(screen.getByRole("option", { name: /Extra/ }));
    });
    expect(screen.getByText("Choose an available account")).toBeVisible();
    await act(async () => { click("Save changes"); });
    expect(submit).not.toHaveBeenCalled();
  });

it.each([expense, move])("keeps the original archived choices in a $kind edit", async editor => {
  const submit = resumeEdit(editor, () => fireEvent.change(amount(), { target: { value: "19" } }));
  await act(async () => { click("Save changes"); });
  expect(submit).toHaveBeenCalledWith(editor.kind, expect.objectContaining(editor.kind === "transaction"
    ? { accountId: "Bank", categoryId: "food", amount: 19 } : { fromAccountId: "Bank", toAccountId: "Wallet", fromAmount: 19 }));
});

it("requires a replacement for a deleted new category in an edit", async () => {
  const submit = resumeEdit(expense, () => {
    fireEvent.click(button("Spent on"));
    fireEvent.click(screen.getByRole("option", { name: /Other/ }));
  });
  expect(screen.getByText("Choose a category")).toBeVisible();
  await act(async () => { click("Save changes"); });
  expect(submit).not.toHaveBeenCalled();
});

it.each(["Expense", "Transfer"] as const)("retries a failed %s list without losing the selection", async kind => {
  const retry = vi.fn();
  const { submit, load, save } = restore(kind, retry);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load accounts");
  expect(button("From account")).not.toHaveTextContent("Bank");
  fireEvent.click(button("Retry"));
  expect(retry).toHaveBeenCalledOnce();
  load([...accounts].reverse());
  expect(screen.queryByText("Could not load accounts")).toBeNull();
  await save();
  expect(submit).toHaveBeenCalledWith(kind === "Expense" ? "transaction" : "transfer", expect.objectContaining(
    kind === "Expense" ? { accountId: "Bank" } : { fromAccountId: "Bank", toAccountId: "Wallet" }));
});
