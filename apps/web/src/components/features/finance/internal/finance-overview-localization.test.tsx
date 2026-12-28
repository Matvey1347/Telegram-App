import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { AccountModal, CategoryModal, TransferModal } from "./finance-overview-modals";
import { FinanceTransactionRow, FinanceTransferRow } from "./finance-overview-list-rows";
import { FinanceTransactionFilterToolbar } from "./finance-transaction-filter-toolbar";
import { InternalTransactionModal } from "./transaction-modal";

const account = { id: "a", name: "Wallet", currency: "USD", initialBalance: 0, isSystem: false, isActive: true };
const category = { id: "c", name: "Travel", type: "expense" as const, isSystem: false };

describe("Finance forms and rows in the interface language", () => {
  it.each([
    ["ru", ["Создать счёт", "Название", "Участник", "Валюта", "Начальная инвестиция", "Отмена", "Сохранить"], "Изменить счёт", "Добавить начальную инвестицию", "Создать категорию", "Тип", "Расход", "Доход", "Изменить категорию"],
    ["en", ["Create account", "Name", "Member", "Currency", "Opening investment", "Cancel", "Save"], "Edit account", "Add opening investment", "Create category", "Type", "Expense", "Income", "Edit category"],
  ] as const)("shows %s labels and submits both forms", async (locale, labels, editAccount, addInvestment, createCategory, type, expense, income, editCategory) => {
    const submit = vi.fn();
    const wrap = (child: React.ReactNode) => <I18nProvider initialLocale={locale}><QueryClientProvider client={new QueryClient()}>{child}</QueryClientProvider></I18nProvider>;
    const { rerender } = render(wrap(<AccountModal open currencies={["USD"]} onClose={vi.fn()} onSubmit={submit} />));
    for (const label of labels) expect(screen.getByText(label)).toBeInTheDocument();
    fireEvent.change(document.querySelector('input[name="name"]')!, { target: { value: "Wallet" } });
    fireEvent.click(screen.getByRole("button", { name: labels[6] }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ name: "Wallet", currency: "USD" }), expect.anything()));
    rerender(wrap(<AccountModal open initial={account} currencies={["USD"]} onClose={vi.fn()} onSubmit={submit} />));
    expect(screen.getByText(editAccount)).toBeInTheDocument();
    expect(screen.getByText(addInvestment)).toBeInTheDocument();
    rerender(wrap(<CategoryModal open initialType="expense" onClose={vi.fn()} onSubmit={submit} />));
    for (const label of [createCategory, labels[1], type, expense, labels[5], labels[6]]) expect(screen.getByText(label)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: expense }));
    expect(screen.getByText(income)).toBeInTheDocument();
    fireEvent.click(screen.getAllByText(expense).at(-1)!);
    fireEvent.change(document.querySelector('input[name="name"]')!, { target: { value: "Travel" } });
    fireEvent.click(screen.getByRole("button", { name: labels[6] }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ name: "Travel", type: "expense" }), expect.anything()));
    rerender(wrap(<CategoryModal open initial={category} initialType="expense" onClose={vi.fn()} onSubmit={submit} />));
    expect(screen.getByText(editCategory)).toBeInTheDocument();
  });

  it("translates empty currency search", () => {
    render(<I18nProvider initialLocale="ru"><QueryClientProvider client={new QueryClient()}>
      <AccountModal open currencies={["USD", "EUR", "GBP", "PLN", "CHF", "JPY"]} onClose={vi.fn()} onSubmit={vi.fn()} />
    </QueryClientProvider></I18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: /USD/ }));
    fireEvent.change(screen.getByPlaceholderText("Поиск…"), { target: { value: "zzzzzz" } });
    expect(screen.getByText("Ничего не найдено")).toBeInTheDocument();
  });

  it("shows the classic windows and rows in Russian, with system categories by their Russian names", () => {
    const adSales = { id: "s", name: "Ad Sales", type: "income" as const, isSystem: true };
    render(<I18nProvider initialLocale="ru"><QueryClientProvider client={new QueryClient()}>
      <TransferModal open accounts={[account] as never} onClose={vi.fn()} onSubmit={vi.fn()} />
      <InternalTransactionModal open title="ZZ" accounts={[account] as never} categories={[adSales] as never} members={[]} initialType="income" onClose={vi.fn()} onSubmit={vi.fn()} />
      <FinanceTransactionRow transaction={{ id: "t", type: "income", amount: 5, currency: "USD", date: "2026-12-01", categoryRef: adSales } as never} onEdit={vi.fn()} onDelete={vi.fn()} />
      <FinanceTransferRow transfer={{ id: "r", fromAmount: 5, toAmount: 5, fromCurrency: "USD", toCurrency: "USD", date: "2026-12-01", fromAccount: account, toAccount: account } as never} onEdit={vi.fn()} onDelete={vi.fn()} />
    </QueryClientProvider></I18nProvider>);
    for (const text of ["Новый перевод", "Откуда", "Куда", "Сумма списания", "Сумма зачисления"]) expect(screen.getByText(text)).toBeInTheDocument();
    for (const name of ["Действия: операция", "Действия: перевод"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Ad Sales|Create|Select|Amount|Category|Description|Cancel|Save/);
  });

  it("filters operations by system categories under their Russian names", () => {
    const adSales = { id: "s", name: "Ad Sales", type: "income" as const, isSystem: true };
    render(<I18nProvider initialLocale="ru"><FinanceTransactionFilterToolbar accounts={[]} categories={[adSales] as never} search="" accountId="" categoryId="s"
      onSearchChange={vi.fn()} onAccountChange={vi.fn()} onAccountFocus={vi.fn()} onCategoryChange={vi.fn()} /></I18nProvider>);
    expect(screen.getByRole("button", { name: "Фильтр операций по категории" })).not.toHaveTextContent("Ad Sales");
    expect(screen.getByRole("button", { name: "Фильтр операций по категории" })).toHaveTextContent(/[А-Я]/);
  });
});
