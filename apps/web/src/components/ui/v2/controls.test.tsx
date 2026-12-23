import "./dialog-test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Button, Modal, Select } from "./primitives";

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
