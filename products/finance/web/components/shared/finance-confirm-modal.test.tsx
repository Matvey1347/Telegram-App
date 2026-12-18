import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FinanceConfirmModal } from "@consumer-finance/web/components/shared/finance-confirm-modal";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";

const renderModal = (
  onConfirm: () => Promise<unknown>,
  onClose = vi.fn(),
  requireConfirmation?: boolean,
) =>
  render(
    <FinanceFeedbackProvider>
      <FinanceConfirmModal
        open
        locale="uk"
        entityName="Рахунок"
        actionLabel="Архівувати"
        description="Опис"
        requireConfirmation={requireConfirmation}
        onClose={onClose}
        onConfirm={onConfirm}
      />
    </FinanceFeedbackProvider>,
  );

describe("FinanceConfirmModal one-click (R268)", () => {
  it("runs the action at once without a dialog, closes and shows one success alert", async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    renderModal(onConfirm, onClose);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Готово.")).toBeInTheDocument();
  });

  it("reports a failure with one alert and closes without a dialog", async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error("failed"));
    const onClose = vi.fn();
    renderModal(onConfirm, onClose);
    await waitFor(() =>
      expect(screen.getAllByText("Не вдалося виконати дію. Спробуйте ще раз.")).toHaveLength(1),
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("FinanceConfirmModal with requireConfirmation (delete all data)", () => {
  it("keeps the dialog, prevents duplicate submission, stays open on error", async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error("failed"));
    const onClose = vi.fn();
    renderModal(onConfirm, onClose, true);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Архівувати" }));
    expect(screen.getByRole("button", { name: "Підтверджуємо…" })).toBeDisabled();
    await waitFor(() =>
      expect(screen.getAllByText("Не вдалося виконати дію. Спробуйте ще раз.")).toHaveLength(1),
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes and shows one success alert after the action", async () => {
    const onClose = vi.fn();
    renderModal(vi.fn().mockResolvedValue(undefined), onClose, true);
    fireEvent.click(screen.getByRole("button", { name: "Архівувати" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Готово.")).toBeInTheDocument();
  });
});
