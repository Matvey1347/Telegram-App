import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import type { Account, Transaction, Transfer } from "@/lib/api";
import {
  FinanceTransactionRow,
  FinanceTransferRow,
} from "./finance-overview-list-rows";

const fromAccount = {
  id: "from-account",
  name: "Poland Card",
  currency: "PLN",
  initialBalance: 0,
  isActive: true,
} as Account;

const toAccount = {
  id: "to-account",
  name: "Ukraine Card",
  currency: "UAH",
  initialBalance: 0,
  isActive: true,
} as Account;

describe("internal finance overview list rows", () => {
  it("shows the selected currency above the original and marks unavailable rates", () => {
    const transaction = {
      id: "foreign-expense",
      accountId: fromAccount.id,
      type: "expense",
      amount: 18,
      currency: "USD",
      category: "Advertising",
      date: "2026-09-10T10:00:00.000Z",
    } as Transaction;
    const row = render(
      <FinanceTransactionRow
        transaction={{ ...transaction, displayAmount: { amount: "738", currency: "UAH" } }}
      />,
    );
    const converted = screen.getByText("-738.00 ₴");
    const original = screen.getByText("-18.00 $");
    expect(converted).toContainElement(original);
    expect(original).toHaveClass("text-xs");

    row.rerender(
      <FinanceTransactionRow
        transaction={{ ...transaction, displayAmount: { amount: "18", currency: "USD" } }}
      />,
    );
    expect(screen.getAllByText("-18.00 $")).toHaveLength(1);
    expect(screen.queryByText("-738.00 ₴")).not.toBeInTheDocument();

    row.rerender(
      <FinanceTransactionRow
        transaction={{
          ...transaction,
          displayAmount: { amount: "18", currency: "USD", rateUnavailable: true },
        }}
      />,
    );
    expect(screen.getAllByText("-18.00 $")).toHaveLength(1);
    expect(screen.getByText("Exchange rate unavailable")).toBeInTheDocument();
  });

  it("pins transaction actions to the top-right on mobile", () => {
    const transaction = {
      id: "transaction-1",
      accountId: fromAccount.id,
      account: fromAccount,
      type: "expense",
      amount: 250,
      currency: "PLN",
      exchangeRateToPrimary: 1,
      amountInPrimaryCurrency: 250,
      category: "Advertising",
      description: "Campaign payment",
      date: "2026-09-10T10:00:00.000Z",
    } as Transaction;

    render(
      <FinanceTransactionRow
        transaction={transaction}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    const row = screen
      .getByText("Campaign payment")
      .closest("[data-finance-row]");
    const actions = row?.querySelector('[data-finance-row-actions="true"]');
    expect(row).toHaveClass("relative", "pr-12", "sm:pr-4");
    expect(actions).toHaveClass("absolute", "right-3", "top-3", "sm:static");
  });

  it("pins transfer actions and renders a responsive stretched SVG connector", () => {
    const transfer = {
      id: "transfer-1",
      fromAccountId: fromAccount.id,
      toAccountId: toAccount.id,
      fromAmount: 2500,
      toAmount: 27205,
      fromCurrency: "PLN",
      toCurrency: "UAH",
      date: "2026-09-10T10:00:00.000Z",
      fromAccount,
      toAccount,
      displayWithdrawal: { amount: "-300", currency: "UAH" },
      displayReceipt: { amount: "280", currency: "UAH" },
    } as Transfer;

    render(
      <FinanceTransferRow
        transfer={transfer}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    const row = screen.getByText("Poland Card").closest("[data-finance-row]");
    const actions = row?.querySelector('[data-finance-row-actions="true"]');
    const arrow = screen.getByRole("img", { name: "Transfer direction" });
    expect(row).toHaveClass(
      "relative",
      "pr-12",
      "md:pr-4",
      "md:grid-cols-2",
    );
    expect(actions).toHaveClass("absolute", "right-3", "top-3");
    expect(actions).not.toHaveClass("md:static");
    expect(arrow).toHaveClass(
      "justify-start",
      "pl-3",
      "md:absolute",
      "md:left-1/2",
      "md:-translate-x-1/2",
      "md:justify-center",
      "md:pl-0",
    );
    expect(arrow.querySelectorAll("svg")).toHaveLength(4);
    expect(arrow.querySelector(".md\\:flex svg")).toHaveClass("flex-1");
    expect(screen.getByText("-300.00 ₴")).toBeInTheDocument();
    expect(screen.getByText("280.00 ₴")).toBeInTheDocument();
    expect(screen.queryByText(/\bzł\b/i)).not.toBeInTheDocument();
  });
  it("keeps the stored description of a sale payment row, as the e2e receipt check reads it", () => {
    const transaction = {
      id: "sale-payment",
      accountId: fromAccount.id,
      type: "income",
      amount: 500,
      currency: "UAH",
      date: "2026-09-11T10:00:00.000Z",
      description: "Telegram ad sale payment cmy2zwbtt00oake2vn456mxco",
      category: "Ad Sales",
      categoryRef: { id: "c1", name: "Ad Sales", isSystem: true, type: "income" },
      adSalePayment: { untitled: true, client: "Anna", dealKind: "ADS", allocations: [] },
    } as unknown as Transaction;

    render(<FinanceTransactionRow readOnly transaction={transaction} />);

    expect(
      screen.getByText("Telegram ad sale payment cmy2zwbtt00oake2vn456mxco"),
    ).toBeInTheDocument();
  });
});
