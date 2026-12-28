import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CategoryModal } from "./finance-overview-modals";

vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ onChange, onPendingChange, disabled }: { onChange: (id: string) => void; onPendingChange?: (pending: boolean) => void; disabled?: boolean }) => <>
    <button type="button" disabled={disabled} onClick={() => onPendingChange?.(true)}>Choose emoji</button>
    <button type="button" onClick={() => { onChange("new-icon"); onPendingChange?.(false); }}>Resolve emoji</button>
  </>,
}));

describe("category emoji selection", () => {
  it("does not submit a stale icon while selection is pending", async () => {
    const submit = vi.fn();
    render(<CategoryModal v2 open initialType="expense" onClose={vi.fn()} onSubmit={submit} />);
    fireEvent.change(screen.getByRole("textbox", { name: /name/i }), { target: { value: "Food" } });
    fireEvent.click(screen.getByRole("button", { name: "Choose emoji" }));
    expect(screen.getByRole("button", { name: "Choose emoji" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("textbox", { name: /name/i }).closest("form")!);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Resolve emoji" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ name: "Food", iconId: "new-icon" }), expect.anything()));
  });

  it("allows saving after closing and reopening during selection", () => {
    const props = { initialType: "expense" as const, onClose: vi.fn(), onSubmit: vi.fn(), v2: true };
    const view = render(<CategoryModal {...props} open />);
    fireEvent.click(screen.getByRole("button", { name: "Choose emoji" }));
    view.rerender(<CategoryModal {...props} open={false} />);
    view.rerender(<CategoryModal {...props} open />);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});
