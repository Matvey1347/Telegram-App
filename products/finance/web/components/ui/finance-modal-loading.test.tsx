import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Modal } from "@consumer-finance/web/components/ui/finance-modal";

describe("Groshly Modal loading state", () => {
  it("covers only the scrollable body with a centered loader and keeps the header usable", () => {
    render(
      <Modal open loading onClose={vi.fn()} title="Allocate">
        <div style={{ height: 3000 }}>Long form</div>
      </Modal>,
    );
    const loader = screen.getByRole("status");
    const scroller = screen.getByText("Long form").parentElement as HTMLElement;
    expect(scroller).not.toContainElement(loader);
    expect(loader).toHaveClass("absolute", "inset-0", "flex", "items-center", "justify-center");
    expect(screen.getByRole("heading", { name: "Allocate" })).toBeVisible();
    expect(scroller).toHaveAttribute("inert");
  });

  it("cannot be dismissed mid-save but closes when idle", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Modal open loading onClose={onClose} title="Allocate">
        <p>Form</p>
      </Modal>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <Modal open onClose={onClose} title="Allocate">
        <p>Form</p>
      </Modal>,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
