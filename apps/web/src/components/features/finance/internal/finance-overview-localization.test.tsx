import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { AccountModal, CategoryModal } from "./finance-overview-modals";

const account = { id: "a", name: "Wallet", currency: "USD", initialBalance: 0, isSystem: false, isActive: true };
const category = { id: "c", name: "Travel", type: "expense" as const, isSystem: false };

describe("Money v2 account and category forms", () => {
  it.each([
    ["ru", ["Создать счёт", "Название", "Участник", "Валюта", "Начальная инвестиция", "Отмена", "Сохранить"], "Изменить счёт", "Добавить начальную инвестицию", "Создать категорию", "Тип", "Расход", "Доход", "Изменить категорию"],
    ["en", ["Create account", "Name", "Member", "Currency", "Opening investment", "Cancel", "Save"], "Edit account", "Add opening investment", "Create category", "Type", "Expense", "Income", "Edit category"],
  ] as const)("shows %s labels and submits both forms", async (locale, labels, editAccount, addInvestment, createCategory, type, expense, income, editCategory) => {
    const submit = vi.fn();
    const wrap = (child: React.ReactNode) => <I18nProvider initialLocale={locale}><QueryClientProvider client={new QueryClient()}>{child}</QueryClientProvider></I18nProvider>;
    const { rerender } = render(wrap(<AccountModal v2 open currencies={["USD"]} onClose={vi.fn()} onSubmit={submit} />));
    for (const label of labels) expect(screen.getByText(label)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: labels[1] }), { target: { value: "Wallet" } });
    fireEvent.click(screen.getByRole("button", { name: labels[6] }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ name: "Wallet", currency: "USD" }), expect.anything()));
    rerender(wrap(<AccountModal v2 open initial={account} currencies={["USD"]} onClose={vi.fn()} onSubmit={submit} />));
    expect(screen.getByText(editAccount)).toBeInTheDocument();
    expect(screen.getByText(addInvestment)).toBeInTheDocument();
    rerender(wrap(<CategoryModal v2 open initialType="income" onClose={vi.fn()} onSubmit={submit} />));
    submit.mockClear();
    for (const label of [createCategory, labels[1], type, labels[5], labels[6]]) expect(screen.getByText(label)).toBeInTheDocument();
    const typeField = screen.getByRole("button", { name: type });
    expect(typeField).toHaveTextContent(income);
    expect(typeField.closest(".nx-box")?.querySelector("legend")).toHaveAttribute("data-label", type);
    const user = userEvent.setup();
    const nameField = screen.getByRole("textbox", { name: labels[1] });
    nameField.focus();
    await user.tab();
    expect(typeField).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    const expenseOption = await screen.findByRole("option", { name: expense });
    await waitFor(() => expect(expenseOption).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(typeField).toHaveFocus();
    expect(typeField).toHaveTextContent(expense);
    await user.click(screen.getByRole("button", { name: labels[6] }));
    expect(nameField).toBeInvalid();
    expect(submit).not.toHaveBeenCalled();
    await user.type(nameField, "Travel");
    await user.click(screen.getByRole("button", { name: labels[6] }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ name: "Travel", type: "expense" }), expect.anything()));

    submit.mockClear();
    rerender(wrap(<CategoryModal v2 open initial={category} initialType="income" onClose={vi.fn()} onSubmit={submit} />));
    expect(screen.getByText(editCategory)).toBeInTheDocument();
    const editName = screen.getByRole("textbox", { name: labels[1] });
    expect(editName).toHaveValue("Travel");
    expect(screen.queryByRole("button", { name: type })).not.toBeInTheDocument();
    await user.clear(editName);
    await user.type(editName, "New name");
    await user.click(screen.getByRole("button", { name: labels[6] }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ name: "New name", type: "expense" }), expect.anything()));
  });

  it("translates empty currency search in v2 and keeps classic labels in Russian", () => {
    const wrap = (v2: boolean) => <I18nProvider initialLocale="ru"><QueryClientProvider client={new QueryClient()}>
      <AccountModal v2={v2} open currencies={["USD", "EUR", "GBP", "PLN", "CHF", "JPY"]} onClose={vi.fn()} onSubmit={vi.fn()} />
    </QueryClientProvider></I18nProvider>;
    const { rerender } = render(wrap(true));
    fireEvent.click(screen.getByRole("button", { name: /USD/ }));
    fireEvent.change(screen.getByPlaceholderText("Поиск…"), { target: { value: "zzzzzz" } });
    expect(screen.getByText("Ничего не найдено")).toBeInTheDocument();
    rerender(wrap(false));
    expect(screen.getByText("Create account")).toBeInTheDocument();
    expect(screen.getByText("Name")).toBeInTheDocument();
  });
});
