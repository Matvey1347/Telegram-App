import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CardActionsMenu, CardMenuAction } from "./card-actions-menu";

const items = () => screen.queryAllByRole("menuitem").map((item) => item.textContent);

describe("CardActionsMenu edit/delete", () => {
  it("puts edit first and delete last around the card's own actions", () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(
      <CardActionsMenu label="Actions" onEdit={onEdit} onDelete={onDelete}>
        <CardMenuAction label="Own" icon={null} />
      </CardActionsMenu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(items()).toEqual(["Edit", "Own", "Delete"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("accepts a custom edit label and omits actions without handlers", () => {
    render(
      <CardActionsMenu label="Actions" editLabel="Continue draft" onEdit={vi.fn()}>
        {null}
      </CardActionsMenu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(items()).toEqual(["Continue draft"]);
  });
});
