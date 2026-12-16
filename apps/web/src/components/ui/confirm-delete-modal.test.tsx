import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDeleteModal } from "./confirm-delete-modal";

describe("ConfirmDeleteModal pending state", () => {
  it("shows the body loader and disables actions while deleting, with no Processing text", () => {
    render(<ConfirmDeleteModal open onClose={vi.fn()} onConfirm={vi.fn()} entityName="role" label="Delete role" pending />);
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: /Delete role/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.queryByText(/Processing/i)).toBeNull();
  });

  it("stays open after confirm when autoCloseOnConfirm is false", () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn().mockRejectedValue(new Error("fail"));
    render(<ConfirmDeleteModal open onClose={onClose} onConfirm={onConfirm} entityName="role" label="Delete role" autoCloseOnConfirm={false} />);
    fireEvent.click(screen.getByRole("button", { name: /Delete role/ }));
    expect(onConfirm).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy");
  });
});
