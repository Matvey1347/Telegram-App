import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ActionMenu } from "./action-menu";
import { ActionSubmenu } from "./action-submenu";

it("opens a portaled submenu on hover, retains checkbox edits and dismisses after recipient selection", () => {
  const select = vi.fn();
  render(<ActionMenu label="Actions">
    <ActionSubmenu label="Recipients" icon={<span />}>
      {(dismiss) => <>
        <label><input type="checkbox" /> Keep editing</label>
        <button role="menuitem" onClick={() => { select(); dismiss(); }}>Recipient</button>
      </>}
    </ActionSubmenu>
  </ActionMenu>);
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  fireEvent.pointerEnter(screen.getByRole("menuitem", { name: "Recipients" }));
  const panel = screen.getByRole("menu", { name: "Recipients" });
  const checkbox = within(panel).getByRole("checkbox");
  fireEvent.pointerDown(checkbox);
  fireEvent.click(checkbox);
  expect(checkbox).toBeChecked();
  expect(panel).toBeVisible();
  fireEvent.click(within(panel).getByRole("menuitem", { name: "Recipient" }));
  expect(select).toHaveBeenCalledOnce();
  expect(panel).not.toBeInTheDocument();
});
