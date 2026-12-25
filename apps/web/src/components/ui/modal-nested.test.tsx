import "@/components/ui/v2/dialog-test";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Modal } from "./modal";
import { Modal as SheetModal } from "./v2/modal";

const escape = (target: Element | Document = document) => fireEvent.keyDown(target, { key: "Escape" });
const titles = () => screen.queryAllByRole("dialog").map(item => item.querySelector("h2, h3")?.textContent);

/** The deal with its delete question, both of which really disappear when closed. */
function Deal({ Question = Modal, busy }: { Question?: typeof Modal; busy?: boolean }) {
  const [open, setOpen] = useState(true);
  const [asking, setAsking] = useState(false);
  return <Modal open={open} onClose={() => setOpen(false)} title="Deal">
    <button onClick={() => setAsking(true)}>Delete payment</button>
    <Question open={asking} loading={busy} onClose={() => setAsking(false)} title="Sure?"><button>Yes</button></Question>
  </Modal>;
}

it("closes a single window on Escape", () => {
  render(<Deal />);
  escape();
  expect(titles()).toEqual([]);
});

it.each([["a shared window", Modal], ["a v2 sheet", SheetModal as typeof Modal]])("closes only %s over another window, then the other one", (_, Question) => {
  render(<Deal Question={Question} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete payment" }));
  expect(titles()).toEqual(["Deal", "Sure?"]);
  escape(screen.getByRole("button", { name: "Yes" }));
  expect(titles()).toEqual(["Deal"]);
  escape(screen.getByRole("button", { name: "Delete payment" }));
  expect(titles()).toEqual([]);
});

it("keeps both windows while the upper one is saving", () => {
  render(<Deal busy />);
  fireEvent.click(screen.getByRole("button", { name: "Delete payment" }));
  escape();
  expect(titles()).toEqual(["Deal", "Sure?"]);
});

it("closes the upper window when both appear at once", () => {
  const lower = vi.fn(), upper = vi.fn();
  render(<><Modal open onClose={lower} title="Lower">1</Modal><Modal open onClose={upper} title="Upper">2</Modal></>);
  escape();
  expect(upper).toHaveBeenCalledOnce();
  expect(lower).not.toHaveBeenCalled();
});

it("leaves an Escape that a control inside has already used", () => {
  const close = vi.fn();
  render(<Modal open onClose={close} title="Form"><input aria-label="Search" onKeyDown={event => event.preventDefault()} /></Modal>);
  escape(screen.getByLabelText("Search"));
  expect(close).not.toHaveBeenCalled();
});

it("keeps Tab inside the upper window only", () => {
  render(<Deal />);
  fireEvent.click(screen.getByRole("button", { name: "Delete payment" }));
  const [, question] = screen.getAllByRole("dialog");
  const buttons = question.querySelectorAll("button");
  buttons[buttons.length - 1].focus();
  fireEvent.keyDown(document.activeElement!, { key: "Tab" });
  expect(buttons[0]).toHaveFocus();
});
