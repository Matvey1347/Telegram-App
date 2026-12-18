import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Modal } from "./modal";

it("allows all dismissal gestures during a background operation", () => {
  const close = vi.fn();
  render(<Modal open loading allowCloseWhileLoading onClose={close} title="Saving">Content</Modal>);
  fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.mouseDown(document.querySelector('[data-modal-overlay="true"]')!);
  expect(close).toHaveBeenCalledTimes(3);
});

it("disables form actions when the original workspace is not selected", () => {
  const close = vi.fn();
  render(<Modal open readOnlyReason="Return to the original workspace" onClose={close} title="Sale" footer={<button>Save draft</button>}><input aria-label="Client" /></Modal>);
  expect(screen.getByText("Return to the original workspace")).toBeVisible();
  expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  expect(screen.getByLabelText("Client").closest("[inert]")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
  expect(close).toHaveBeenCalledOnce();
});
