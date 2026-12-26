import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { telegramChannelsApi, type Account } from "@/lib/api";
import { RecordMoney } from "./record-money";

const accounts = ["Bank", "Wallet"].map(id => ({ id, name: id, currency: "USD", isActive: true })) as Account[];
const click = (name: string) => fireEvent.click(screen.getByText(name, { selector: "button" }));
const amount = () => screen.getByRole("spinbutton", { name: "Amount" });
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
  expect(amount()).toHaveValue(16.25);
  click("Cancel");
  click("Save draft");
  expect(close).toHaveBeenCalledOnce();
  first.unmount();
  const second = open();
  fireEvent.click(screen.getByRole("button", { name: /Continue draft/ }));
  expect(screen.getByRole("button", { name: kind, pressed: true })).toBeVisible();
  expect(amount()).toHaveValue(16.25);
  click("Cancel");
  click("Delete draft");
  second.unmount();
  open();
  expect(amount()).toHaveValue(null);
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
  if (success) expect(amount()).toHaveValue(null);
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
  expect(screen.getByRole("spinbutton", { name: "Received" })).toHaveValue(12);
});

const food = { id: "food", type: "expense" as const, name: "Food", isSystem: false };
const other = { ...food, id: "other", name: "Other" };
const button = (name: string) => screen.getByRole("button", { name });
function restore(kind: "Expense" | "Transfer") {
  const submit = vi.fn();
  const client = new QueryClient();
  const form = (list?: Account[], categories?: typeof food[]) => <QueryClientProvider client={client}>
    <RecordMoney open accounts={list ?? []} accountsReady={!!list} categories={categories}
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
  expect(button("Other")).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByText("Choose a category")).toBeVisible();
  await save();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(button("Other"));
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
