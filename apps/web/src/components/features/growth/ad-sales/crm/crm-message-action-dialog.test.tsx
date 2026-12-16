import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { CrmMessageActionDialog } from "./crm-message-action-dialog";

vi.mock("./crm-forward-recipients", () => ({ CrmForwardRecipients: () => null }));

function Host({ onExecute }: { onExecute: () => Promise<boolean> }) {
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  if (!open) return null;
  return <CrmMessageActionDialog selection={{ kind: "DELETE", message: { id: "m", conversationId: "c" } as never }} workspaceId="w" accountId="a"
    pending={pending} blocked={false} onClose={() => setOpen(false)}
    onExecute={async () => { setPending(true); try { return await onExecute(); } finally { setPending(false); } }} />;
}

describe("CRM message delete dialog UX", () => {
  it("shows a body loader with a disabled footer while deleting, then closes", async () => {
    let finish!: () => void;
    render(<Host onExecute={() => new Promise<boolean>((resolve) => { finish = () => resolve(true); })} />);
    await userEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Confirm deletion" })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("stays open without a loader when deletion is not confirmed", async () => {
    render(<Host onExecute={async () => false} />);
    await userEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy");
    expect(screen.getByRole("button", { name: "Confirm deletion" })).toBeEnabled();
  });
});
