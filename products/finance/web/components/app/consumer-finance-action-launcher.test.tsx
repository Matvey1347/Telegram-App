import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { financeCoreCopy } from "@consumer-finance/web/components/i18n/core";
import { ConsumerFinanceActionLauncher } from "@consumer-finance/web/components/app/consumer-finance-action-launcher";

describe("ConsumerFinanceActionLauncher", () => {
  it("shows only neutral expense, income and transfer actions in the header", () => {
    const onAction = vi.fn();
    render(<ConsumerFinanceActionLauncher copy={financeCoreCopy("ru")} onAction={onAction} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(3);
    expect(buttons.map((button) => button.textContent)).toEqual(["Расход", "Доход", "Переводы"]);
    expect(buttons[0]).not.toHaveClass("bg-sky-500");
    fireEvent.click(buttons[0]);
    expect(onAction).toHaveBeenCalledWith("expense");
  });

  it("uses a receipt icon for the expense action instead of a generic down arrow", () => {
    render(<ConsumerFinanceActionLauncher copy={financeCoreCopy("ru")} onAction={vi.fn()} />);
    const expenseButton = screen.getByRole("button", { name: "Расход" });
    expect(expenseButton.querySelector("svg")).toHaveClass("lucide-receipt");
    expect(expenseButton.querySelector("svg")).not.toHaveClass("lucide-arrow-down");
  });

  it("closes the compact action menu when the user clicks outside it", () => {
    render(
      <ConsumerFinanceActionLauncher
        compact
        copy={financeCoreCopy("ru")}
        onAction={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Добавить операцию" }));
    expect(screen.getByRole("button", { name: "Расход" })).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("button", { name: "Расход" })).not.toBeInTheDocument();
  });
});
