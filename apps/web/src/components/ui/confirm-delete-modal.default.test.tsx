import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ConfirmDeleteModal } from "./confirm-delete-modal";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("ConfirmDeleteModal default flow", () => {
  it("shows the body loader with a disabled footer while deleting, then closes on success", async () => {
    const gate = deferred();
    render(<ConfirmDeleteModalHarness onConfirm={() => gate.promise} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.queryByText(/Processing…|Deleting/)).toBeNull();
    gate.resolve();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("stays open without a loader when the delete fails", async () => {
    const gate = deferred();
    render(<ConfirmDeleteModalHarness onConfirm={() => gate.promise} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    gate.reject(new Error("nope"));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm deletion" })).toBeEnabled();
  });

  it("closes right away for a synchronous confirm", () => {
    render(<ConfirmDeleteModalHarness onConfirm={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
    return waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

import { useState } from "react";
function ConfirmDeleteModalHarness({ onConfirm }: { onConfirm: () => void | Promise<unknown> }) {
  const [open, setOpen] = useState(true);
  return <ConfirmDeleteModal open={open} entityName="X" onClose={() => setOpen(false)} onConfirm={onConfirm} />;
}
