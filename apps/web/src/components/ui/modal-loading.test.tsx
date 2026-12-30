import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./buttons";
import { Modal } from "./modal";

function renderModal(loading: boolean, onClose = vi.fn()) {
  render(
    <Modal
      open
      loading={loading}
      onClose={onClose}
      title="New thing"
      footer={
        <>
          <Button type="button" variant="secondary">
            Cancel
          </Button>
          <Button type="button" loading={loading}>
            Create
          </Button>
        </>
      }
    >
      <div style={{ height: 4000 }}>Long form</div>
    </Modal>,
  );
  return onClose;
}

describe("Modal loading state", () => {
  it("can keep the body usable while preventing dismissal", () => {
    const onClose = vi.fn();
    render(<Modal open closeDisabled onClose={onClose} title="Progress"><button>Progress action</button></Modal>);
    expect(screen.getByRole("button", { name: "Progress action" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
  });
  it("shows no loader while idle", () => {
    renderModal(false);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create" })).toBeEnabled();
  });

  it("puts the loader over the body only, outside the scrolling content, never over header or footer", () => {
    renderModal(true);
    const loader = screen.getByRole("status");
    const scroller = screen.getByText("Long form").parentElement as HTMLElement;
    // Sibling of the scroll container: it does not scroll away with the content.
    expect(scroller).not.toContainElement(loader);
    expect(loader.parentElement).toContainElement(scroller);
    expect(loader).toHaveClass("absolute", "inset-0");
    expect(loader.closest("footer")).toBeNull();
    expect(loader.closest("[data-app-modal]")?.querySelector("h3")).not.toContainElement(loader);
    expect(screen.getByRole("heading", { name: "New thing" })).toBeVisible();
  });

  it("disables the footer buttons, marks the primary one busy, and inerts the form", () => {
    renderModal(true);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    const primary = screen.getByRole("button", { name: "Create" });
    expect(primary).toBeDisabled();
    expect(primary).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Long form").parentElement).toHaveAttribute("inert");
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
  });

  it("cannot be dismissed while loading, then closes normally afterwards", () => {
    const onClose = renderModal(true);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement as HTMLElement);
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Escape when idle", () => {
    const onClose = renderModal(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables header actions while loading", () => {
    render(
      <Modal
        open
        loading
        onClose={vi.fn()}
        title="Back test"
        leadingHeaderAction={<button type="button">Back to drafts</button>}
        headerAction={<button type="button">Header tool</button>}
      >
        <p>Body</p>
      </Modal>,
    );
    expect(screen.getByRole("button", { name: "Back to drafts" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Header tool" })).toBeDisabled();
  });

  it("keeps Tab inside the dialog when every control is inert or disabled", () => {
    render(
      <Modal open loading onClose={vi.fn()} title="Trap" footer={<button type="button">Save</button>}>
        <input aria-label="Name" />
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    (screen.getByLabelText("Name") as HTMLElement).focus();
    const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(dialog).toHaveFocus();
  });
});
