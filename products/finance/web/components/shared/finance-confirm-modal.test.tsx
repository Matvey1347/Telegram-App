import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FinanceConfirmModal } from "@consumer-finance/web/components/shared/finance-confirm-modal";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";

const renderModal = (onConfirm: () => Promise<unknown>, onClose = vi.fn()) =>
  render(
    <FinanceFeedbackProvider>
      <FinanceConfirmModal
        open
        locale="uk"
        entityName="Рахунок"
        actionLabel="Архівувати"
        description="Опис"
        onClose={onClose}
        onConfirm={onConfirm}
      />
    </FinanceFeedbackProvider>,
  );

describe("FinanceConfirmModal", () => {
  it("prevents duplicate submission and reports a mutation error with one alert, window stays open", async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error("failed"));
    const onClose = vi.fn();
    renderModal(onConfirm, onClose);
    fireEvent.click(screen.getByRole("button", { name: "Архівувати" }));
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Підтверджуємо…" })).toBeDisabled();
    await waitFor(() =>
      expect(screen.getAllByText("Не вдалося виконати дію. Спробуйте ще раз.")).toHaveLength(1),
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading" })).not.toBeInTheDocument();
    expect(screen.queryByText(/processing/i)).not.toBeInTheDocument();
  });

  it("closes and shows one success alert after the action", async () => {
    const onClose = vi.fn();
    renderModal(vi.fn().mockResolvedValue(undefined), onClose);
    fireEvent.click(screen.getByRole("button", { name: "Архівувати" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Готово.")).toBeInTheDocument();
  });
});
