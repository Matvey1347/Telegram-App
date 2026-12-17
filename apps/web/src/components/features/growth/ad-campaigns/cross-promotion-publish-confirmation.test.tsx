import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { CrossPromotionPublishConfirmation } from "./cross-promotion-publish-confirmation";

it("keeps both replacement actions in the shared modal footer", () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  render(<CrossPromotionPublishConfirmation open isDraft={false} saving={false} onClose={onClose} onConfirm={onConfirm} />);

  const dialog = within(screen.getByRole("dialog", { name: "Replace published posts now?" }));
  const confirm = dialog.getByRole("button", { name: "Delete and publish now" });
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  expect(confirm.closest("footer")).toContainElement(cancel);
  fireEvent.click(cancel);
  expect(onClose).toHaveBeenCalledOnce();
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(onConfirm).toHaveBeenCalledOnce();
});

it("prevents confirming while publication is pending", () => {
  const onConfirm = vi.fn();
  render(<CrossPromotionPublishConfirmation open isDraft saving onClose={vi.fn()} onConfirm={onConfirm} />);

  expect(screen.getByRole("dialog", { name: "Publish draft now?" })).toBeVisible();
  const pending = screen.getByRole("button", { name: "Publishing…" });
  expect(pending).toBeDisabled();
  expect(pending).toHaveAttribute("aria-busy", "true");
  fireEvent.click(pending);
  expect(onConfirm).not.toHaveBeenCalled();
});

it("shows the modal loader and disables the footer while saving", () => {
  render(<CrossPromotionPublishConfirmation open isDraft={false} saving onClose={vi.fn()} onConfirm={vi.fn()} />);

  expect(document.querySelector("[data-modal-loader]")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Replacing…" })).toBeDisabled();
});
