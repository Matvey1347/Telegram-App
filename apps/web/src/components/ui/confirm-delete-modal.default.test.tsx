import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDeleteModal } from "./confirm-delete-modal";

function setup(onConfirm: () => unknown) {
  const onClose = vi.fn();
  render(<ConfirmDeleteModal open entityName="X" onClose={onClose} onConfirm={onConfirm as never} />);
  return { onClose };
}

const confirm = () => fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));

describe("ConfirmDeleteModal default behaviour", () => {
  it("shows the loader with a disabled footer while onConfirm runs and closes after success", async () => {
    let release: () => void = () => undefined;
    const { onClose } = setup(() => new Promise<void>((resolve) => { release = resolve; }));
    confirm();
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.queryByText(/processing/i)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("stays open without a loader when onConfirm fails", async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error("nope"));
    const { onClose } = setup(onConfirm);
    confirm();
    await waitFor(() => expect(onConfirm).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  it("closes at once when onConfirm is synchronous", () => {
    const { onClose } = setup(() => undefined);
    confirm();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
