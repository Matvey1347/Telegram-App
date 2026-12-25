import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Modal } from "./modal";

describe("Modal on a phone is a bottom sheet with a grab handle (9818)", () => {
  it("anchors the window to the bottom edge below sm and draws a handle above its header", () => {
    render(<Modal open onClose={vi.fn()} title="Sheet"><p>Body</p></Modal>);
    const dialog = screen.getByRole("dialog", { name: "Sheet" });
    const overlay = dialog.parentElement as HTMLElement;
    expect(overlay).toHaveClass("items-end", "sm:items-center");
    expect(dialog).toHaveClass("rounded-t-2xl", "sm:rounded-lg");
    const handle = dialog.querySelector("[data-modal-handle]");
    expect(handle).not.toBeNull();
    expect(handle).toHaveAttribute("aria-hidden", "true");
    expect(handle).toHaveClass("sm:hidden");
    expect(dialog.firstElementChild).toBe(handle);
  });
});
