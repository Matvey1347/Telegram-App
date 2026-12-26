import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { AccountModal, CategoryModal } from "./finance-overview-modals";

vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: ({ onChange }: { onChange: (id: string) => void }) => <button type="button" onClick={() => onChange("icon-2")}>Choose icon</button> }));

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
    fireEvent.change(document.querySelector('input[name="name"]')!, { target: { value: "Wallet" } });
    fireEvent.click(screen.getByRole("button", { name: labels[6] }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ name: "Wallet", currency: "USD" }), expect.anything()));
    rerender(wrap(<AccountModal v2 open initial={account} currencies={["USD"]} onClose={vi.fn()} onSubmit={submit} />));
    expect(screen.getByText(editAccount)).toBeInTheDocument();
    expect(screen.getByText(addInvestment)).toBeInTheDocument();
    rerender(wrap(<CategoryModal v2 open initialType="expense" onClose={vi.fn()} onSubmit={submit} />));
    for (const label of [createCategory, labels[1], type, expense, labels[5], labels[6]]) expect(screen.getByText(label)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: expense }));
    expect(screen.getByText(income)).toBeInTheDocument();
    fireEvent.click(screen.getAllByText(expense).at(-1)!);
    fireEvent.change(document.querySelector('input[name="name"]')!, { target: { value: "Travel" } });
    fireEvent.click(screen.getByRole("button", { name: labels[6] }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ name: "Travel", type: "expense" })));
    rerender(wrap(<CategoryModal v2 open initial={category} initialType="expense" onClose={vi.fn()} onSubmit={submit} />));
    expect(screen.getByText(editCategory)).toBeInTheDocument();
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

  it.each([false, true])("submits only editable category fields when editing (v2=%s)", async (v2) => {
    const submit = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><CategoryModal v2={v2} open initial={{ ...category, iconId: "icon-1" }} initialType="expense" onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>);
    fireEvent.change(document.querySelector('input[name="name"]')!, { target: { value: "Trips" } });
    fireEvent.click(screen.getByRole("button", { name: "Choose icon" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(submit.mock.calls[0]?.[0]).toEqual({ name: "Trips", iconId: "icon-2" }));
  });

  it("submits the changed icon for a system category without its type", async () => {
    const submit = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><CategoryModal open initial={{ ...category, isSystem: true }} initialType="expense" onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Choose icon" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(submit.mock.calls[0]?.[0]).toEqual({ name: "Travel", iconId: "icon-2" }));
  });
});
