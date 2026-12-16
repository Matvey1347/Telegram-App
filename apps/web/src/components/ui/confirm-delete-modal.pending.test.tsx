import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ConfirmDeleteModal } from "./confirm-delete-modal";

const control = { fail: false, release: () => undefined as void };
let gate: Promise<void> = Promise.resolve();

function Harness() {
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  return (
    <ConfirmDeleteModal
      open={open}
      entityName="X"
      autoCloseOnConfirm={false}
      pending={pending}
      onClose={() => setOpen(false)}
      onConfirm={async () => {
        setPending(true);
        try {
          await gate;
          if (control.fail) throw new Error("nope");
          setOpen(false);
        } finally {
          setPending(false);
        }
      }}
    />
  );
}

describe("ConfirmDeleteModal pending state", () => {
  it("shows the loader with a disabled footer, then closes on success", async () => {
    control.fail = false;
    gate = new Promise<void>((resolve) => { control.release = resolve; });
    render(<Harness />);
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    control.release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("stays open without loader when the action fails", async () => {
    control.fail = true;
    gate = Promise.resolve();
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
