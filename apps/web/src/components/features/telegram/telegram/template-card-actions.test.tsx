import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TemplateCardActions } from "./template-card-actions";

describe("TemplateCardActions", () => {
  it("shows named blue edit and red delete actions and preserves disabled deletion", () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(<TemplateCardActions editLabel="Edit template" deleteLabel="Delete template" onEdit={onEdit} onDelete={onDelete} deleteDisabled />);
    const edit = screen.getByRole("button", { name: "Edit template" });
    const remove = screen.getByRole("button", { name: "Delete template" });
    expect(edit).toHaveClass("bg-blue-600");
    expect(remove).toHaveClass("border-red-700", "text-red-300");
    expect(remove).toBeDisabled();
    fireEvent.click(edit);
    expect(onEdit).toHaveBeenCalledOnce();
  });
});
