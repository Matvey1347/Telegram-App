import "./dialog-test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it } from "vitest";
import { ExitDialog } from "./exit-dialog";
import { Modal } from "./primitives";

// A browser moves focus to the first control of a dialog it shows, which is the header's close button.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
    this.querySelector<HTMLElement>("button, input")?.focus();
  };
});
const nothing = () => undefined;

it("opens «Save draft?» with no button chosen, and Tab still walks the buttons", async () => {
  render(<ExitDialog open onSave={nothing} onStay={nothing} onDiscard={nothing} />);
  const back = screen.getByRole("button", { name: "Back" });
  expect(back).not.toHaveFocus();
  // The window itself holds the focus, without an outline of its own.
  const sheet = screen.getByRole("heading", { name: "Save draft?" }).closest("section");
  expect(sheet).toHaveFocus();
  expect(sheet).toHaveClass("outline-none");
  const user = userEvent.setup();
  await user.tab();
  expect(back).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Save draft" })).toHaveFocus();
});

it("leaves the focus where a window asked for it", () => {
  render(<Modal open title="New account" onClose={nothing}><input aria-label="Name" data-initial-focus /></Modal>);
  expect(screen.getByLabelText("Name")).toHaveFocus();
});
