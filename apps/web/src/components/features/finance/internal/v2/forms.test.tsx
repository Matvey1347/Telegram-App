import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { telegramChannelsApi, type Account } from "@/lib/api";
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
