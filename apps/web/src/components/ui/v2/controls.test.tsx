import "./dialog-test";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CustomSelect, DateInput, DateRangeInput, MultiSelect, Select as ClassicSelect, TimeInput } from "../primitives";
import { AddButton, Button, Input, Modal, Select, Textarea, UndoBar } from "./primitives";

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

it("keeps the add button small and leaves only its plus on a phone, including in a page header", async () => {
  const add = vi.fn();
  render(<AddButton label="Add channel" onClick={add} />);
  const button = screen.getByRole("button", { name: "Add channel" });
  expect(button).toHaveClass("nx-btn", "nx-add");
  expect(button).toHaveTextContent("Add channel");
  await userEvent.click(button);
  expect(add).toHaveBeenCalledOnce();
  expect(shared).toMatch(/\.nx-btn\.nx-add \{[^}]*width: auto;[^}]*min-height: 40px;/);
  const phone = shared.slice(shared.indexOf("@media (max-width: 767px)"));
  expect(phone).toMatch(/html\[data-design="v2"\] \.nx-add > span \{ display: none; \}/);
  expect(phone).toMatch(/html\[data-design="v2"\] \.nx-btn\.nx-add \{ width: 44px; min-height: 44px;/);
});

it("gives text, date, time and select fields one height in v2, ours and the shared classic ones", () => {
  render(<>
    <Input aria-label="Name" />
    <Select aria-label="Format"><option>One</option></Select>
    <DateInput aria-label="Day" value="2026-12-25" onChange={vi.fn()} />
    <DateRangeInput from="" to="" onChange={vi.fn()} />
    <TimeInput aria-label="Time" value="18:10" onChange={vi.fn()} />
    <ClassicSelect aria-label="Account"><option>One</option></ClassicSelect>
    <CustomSelect ariaLabel="Channel" value="" onChange={vi.fn()} options={[]} />
    <MultiSelect ariaLabel="Channels" value={[]} onChange={vi.fn()} options={[]} />
    <Textarea aria-label="Note" />
  </>);
  const fields = [screen.getByLabelText("Name"), screen.getByRole("button", { name: "Format" }), screen.getByRole("button", { name: "Select Day" }),
    screen.getByLabelText("Time"), screen.getByRole("button", { name: "Account" }), screen.getByRole("button", { name: "Channel" }),
    screen.getByRole("button", { name: "Channels" })];
  for (const field of fields) expect(field.matches(".nx-field, [data-field]")).toBe(true);
  expect(document.querySelectorAll("[data-field]")).toHaveLength(7);
  // One rule sets the height; a text of several lines and the line inside a labelled box keep their own.
  expect(shared).toMatch(/:is\(\.nx-field, \[data-field\]\):not\(textarea, \.nx-box \*\) \{ box-sizing: border-box; min-height: 46px; \}/);
  // A boxed field of a step window is as high: its control has the height, the box adds nothing.
  expect(shared).toContain(".nx-box { position: relative; padding: 0 14px; }");
  expect(shared).toMatch(/\.nx-box-control \{[^}]*min-height: var\(--nx-field-control-height, 46px\); \}/);
  // 24 px of text, 10 px above and below and the border: the same 46 px for a select button and an input.
  expect(shared).toMatch(/\.nx-field \{ width: 100%; padding: 10px 12px; font-size: 16px; line-height: 24px;/);
});
