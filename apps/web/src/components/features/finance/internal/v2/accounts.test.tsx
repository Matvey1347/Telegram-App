import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FinanceDisplayProvider } from "@/providers/finance-display-provider";
import { accountsApi } from "@/lib/api";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import type { Account } from "@/lib/api";
import { AccountList, BalanceHero } from "./accounts";

const account = (name: string, balance: number) => ({
  id: name, name, balance, currency: "USD", isActive: true, isSystem: false, initialBalance: 0,
}) as Account;

it("ranks positive balances in display currency and opens the selected ledger", () => {
  const open = vi.fn();
  const foreign = { ...account("Travel", 3), currency: "EUR", displayBalance: { amount: "20", currency: "USD" } };
  render(<AccountList items={[account("Debt", -9), foreign, account("Bank", 60)]} complete onOpen={open} />);
  expect(screen.getAllByRole("button")[0]).toHaveTextContent("Bank");
  expect(screen.getByText("75%")).toBeVisible();
  fireEvent.click(screen.getByText("25%"));
  expect(open).toHaveBeenCalledWith(foreign);
  expect(screen.getByText("Debt")).toBeVisible();
});

it("does not present a page or mixed currencies as a complete portfolio", () => {
  const items = [account("Bank", 1), account("Card", 2)];
  const view = render(<AccountList items={items} complete={false} onOpen={vi.fn()} />);
  expect(screen.queryByText(/%/)).toBeNull();
  view.rerender(<AccountList items={[items[0], { ...items[1], currency: "EUR" }]} complete onOpen={vi.fn()} />);
  expect(screen.queryByText(/%/)).toBeNull();
});

it("distinguishes accounts with the same name by owner", () => {
  const items = ["Mary", "Alex"].map(name => ({
    ...account("Card", 10), id: name, assignedMember: { user: { name } },
  } as Account));
  render(<AccountList items={items} complete onOpen={vi.fn()} />);
  expect(screen.getByText("Card (Mary)")).toBeVisible();
  expect(screen.getByText("Card (Alex)")).toBeVisible();
});

it("keeps a known zero distinct from a missing balance", () => {
  const unknown = { ...account("Archived", 0), balance: undefined, calculatedBalance: null };
  render(<AccountList items={[unknown, account("Wallet", 0)]} complete onOpen={vi.fn()} />);
  expect(screen.getByRole("button", { name: /Archived/ })).not.toHaveTextContent("0 $");
  expect(screen.getByRole("button", { name: /Wallet/ })).toHaveTextContent("0 $");
});

it("requests current quotes for the entire scope and shows the hryvnia total", async () => {
  const balances = vi.spyOn(accountsApi, "balances").mockResolvedValue([{ currency: "UAH", balance: 23736.2 }]);
  render(<QueryClientProvider client={new QueryClient()}>
    <FinanceDisplayProvider workspaceId="test" primaryCurrency="UAH" canChoose={false} loadRates={false}>
      <BalanceHero scope="all" />
    </FinanceDisplayProvider>
  </QueryClientProvider>);
  expect(await screen.findByText("23,736.2 ₴")).toBeVisible();
  expect(balances).toHaveBeenCalledWith({ scope: "all", displayCurrency: "UAH", ratePolicy: "refresh" });
});
