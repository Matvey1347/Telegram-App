import "./dialog-test";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AddButton, Button, Modal, Select, UndoBar } from "./primitives";

const shared = readFileSync(resolve(__dirname, "../../../app/(internal)/nexeloq-v2/components.css"), "utf8");

it("searches metadata, skips disabled rows and dismisses only the active sheet", async () => {
  const user = userEvent.setup(), close = vi.fn();
  render(<Modal open title="New sale" onClose={close}>
    <Select aria-label="Channel" name="channel" defaultValue="saved">
      <option hidden value="saved">Saved</option>
      <option disabled>West</option>
      {["One", "Two", "Three", "Four", "Five"].map(label =>
        <option key={label} data-option-meta="West">{label}</option>)}
    </Select>
  </Modal>);
  const trigger = screen.getByRole("button", { name: "Channel" });
  await user.click(trigger);
  expect(screen.queryByRole("option", { name: "Saved" })).toBeNull();
  await user.keyboard("west{ArrowDown}");
  expect(screen.getByRole("option", { name: /One/ })).toHaveFocus();
  await user.keyboard("{End}{Enter}");
  expect(trigger).toHaveTextContent("Five");
  expect(trigger).toHaveFocus();
  await user.keyboard("{ArrowUp}");
  expect(screen.getByRole("option", { name: /Five/ })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(close).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  expect(close).toHaveBeenCalledOnce();
});

it("keeps a busy sheet open and prevents another action", async () => {
  const close = vi.fn(), user = userEvent.setup();
  render(<Modal open loading title="Delete" onClose={close} footer={<Button>Delete</Button>}>Details</Modal>);
  expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  await user.click(screen.getByRole("dialog"));
  expect(close).not.toHaveBeenCalled();
});

it("isolates native cancel and close events from child dialogs and file pickers", async () => {
  const close = vi.fn(), user = userEvent.setup();
  render(<Modal open title="Sale" onClose={close}>
    <input type="file" aria-label="Upload" />
    <Select aria-label="Channel"><option>One</option></Select>
  </Modal>);
  const parent = screen.getByRole("dialog");
  await user.click(screen.getByRole("button", { name: "Channel" }));
  fireEvent(screen.getByRole("dialog", { name: "Channel" }), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent(screen.getByLabelText("Upload"), new Event("cancel", { bubbles: true }));
  expect(close).not.toHaveBeenCalled();
  (parent as HTMLDialogElement).close();
  fireEvent(parent, new Event("close"));
  expect(close).toHaveBeenCalledOnce();
});

it("requires a press that starts and ends on the backdrop", async () => {
  const close = vi.fn(), user = userEvent.setup();
  render(<Modal open title="Sale" onClose={close}><p>Details</p></Modal>);
  const backdrop = screen.getByRole("dialog");
  await user.pointer([{ target: screen.getByText("Details"), keys: "[MouseLeft>]" }, { target: backdrop, keys: "[/MouseLeft]" }]);
  expect(close).not.toHaveBeenCalled();
  await user.click(backdrop);
  expect(close).toHaveBeenCalledOnce();
});

it("keeps the reason and dismissal available while locking edits and actions", () => {
  render(<Modal open title="Sale" onClose={vi.fn()} readOnlyReason="Switch workspace"
    headerAction={<Button>Edit</Button>} footer={<Button>Save</Button>}>
    <input aria-label="Client" />
  </Modal>);
  expect(screen.getByRole("alert")).toHaveTextContent("Switch workspace");
  expect(screen.getByLabelText("Client").closest("[inert]")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
});

it("gives a second identical notification its own seven seconds", () => {
  vi.useFakeTimers();
  try {
    const props = { message: "Removed", label: "Undo", onUndo: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<UndoBar {...props} id={1} />);
    vi.advanceTimersByTime(6000);
    rerender(<UndoBar {...props} id={2} />);
    vi.advanceTimersByTime(6999);
    expect(props.onClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(props.onClose).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it("filters options sharing a value without leaving stale choices", async () => {
  const user = userEvent.setup();
  render(<Select aria-label="Channel">
    {["First", "Second", "Third", "Fourth", "Fifth", "Sixth"].map((label, index) =>
      <option key={label} value={index < 3 ? "" : index}>{label}</option>)}
  </Select>);
  await user.click(screen.getByRole("button", { name: "Channel" }));
  await user.keyboard("six");
  expect(screen.getAllByRole("option").map(o => o.textContent)).toEqual(["Sixth"]);
});

it("keeps the add button of a page small and leaves only its plus in the tabs row of a phone", async () => {
  const add = vi.fn();
  render(<AddButton label="Add channel" onClick={add} />);
  const button = screen.getByRole("button", { name: "Add channel" });
  expect(button).toHaveClass("nx-btn", "nx-add");
  expect(button).toHaveTextContent("Add channel");
  await userEvent.click(button);
  expect(add).toHaveBeenCalledOnce();
  expect(shared).toMatch(/\.nx-btn\.nx-add \{[^}]*width: auto;[^}]*min-height: 40px;/);
  const phone = shared.slice(shared.indexOf("@media (max-width: 767px)"));
  expect(phone).toMatch(/\[data-v2-section-tabs\] \.nx-add > span \{ display: none; \}/);
  expect(phone).toMatch(/\[data-v2-section-tabs\] \.nx-btn\.nx-add \{ width: 44px; min-height: 44px;/);
});
