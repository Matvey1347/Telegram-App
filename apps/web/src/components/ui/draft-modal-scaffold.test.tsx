import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DraftModalScaffold } from "./draft-modal-scaffold";

const draft = {
  id: "d1",
  createdAt: "2026-09-15T10:00:00.000Z",
  updatedAt: "2026-09-15T11:00:00.000Z",
  schemaVersion: 1,
  form: { name: "Idea" },
};

function setup(drafts: (typeof draft)[]) {
  const handlers = {
    onClose: vi.fn(),
    onContinueDraft: vi.fn(),
    onDeleteDraft: vi.fn(),
    onCreateDraft: vi.fn(),
  };
  render(
    <DraftModalScaffold
      open
      title="New idea"
      drafts={drafts}
      draftTitleFor={(form) => form.name}
      {...handlers}
    >
      <input aria-label="Name" />
    </DraftModalScaffold>,
  );
  return handlers;
}

describe("DraftModalScaffold", () => {
  it("replaces the form with the picker while drafts are pending", () => {
    const handlers = setup([draft]);
    expect(screen.queryByLabelText("Name")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Continue draft Idea" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete draft Idea" }));
    fireEvent.click(screen.getByRole("button", { name: "Create new" }));
    expect(handlers.onContinueDraft).toHaveBeenCalledWith(draft);
    expect(handlers.onDeleteDraft).toHaveBeenCalledWith(draft);
    expect(handlers.onCreateDraft).toHaveBeenCalledTimes(1);
  });

  it("shows the form without drafts and closes through the modal", () => {
    const handlers = setup([]);
    expect(screen.getByLabelText("Name")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });
});
