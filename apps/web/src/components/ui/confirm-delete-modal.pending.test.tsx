import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDeleteModal } from "./confirm-delete-modal";

describe("ConfirmDeleteModal pending state", () => {
  it("shows the body loader and disables the footer while pending", () => {
    render(<ConfirmDeleteModal open entityName="X" pending autoCloseOnConfirm={false} onClose={vi.fn()} onConfirm={vi.fn()} />);
    expect(document.querySelector("[data-modal-loader]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("stays open after confirm when autoCloseOnConfirm is false", () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(<ConfirmDeleteModal open entityName="X" autoCloseOnConfirm={false} onClose={onClose} onConfirm={onConfirm} />);
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
    expect(onConfirm).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
