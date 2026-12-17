import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDeleteModal } from "./confirm-delete-modal";

vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));

describe("ConfirmDeleteModal (one-click delete)", () => {
  it("runs the delete at once with no dialog, then closes", async () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(<ConfirmDeleteModal open onClose={onClose} onConfirm={onConfirm} entityName="role" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does nothing while closed and runs only once per opening", () => {
    const onConfirm = vi.fn();
    const { rerender } = render(<ConfirmDeleteModal open={false} onClose={vi.fn()} onConfirm={onConfirm} entityName="x" />);
    expect(onConfirm).not.toHaveBeenCalled();
    rerender(<ConfirmDeleteModal open onClose={vi.fn()} onConfirm={onConfirm} entityName="x" />);
    rerender(<ConfirmDeleteModal open onClose={vi.fn()} onConfirm={onConfirm} entityName="x" />);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("swallows a rejected delete (the API layer shows the error)", async () => {
    const onClose = vi.fn();
    render(<ConfirmDeleteModal open onClose={onClose} onConfirm={() => Promise.reject(new Error("no"))} entityName="x" />);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
