import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: () => null }));
import { WorkspaceMemberModal } from "./workspace-member-modal";

const props = {
  open: true,
  mode: "create" as const,
  onClose: vi.fn(),
  onSubmit: vi.fn(),
  currentRole: "owner" as const,
  telegramAccounts: [],
  accountOwnerById: new Map(),
  roles: [],
  rolesLoading: false,
  rolesError: false,
};

describe("WorkspaceMemberModal saving", () => {
  it("shows the loader while the member is saved, no Processing text", () => {
    render(<WorkspaceMemberModal {...props} loading />);
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText(/Processing/i)).toBeNull();
  });

  it("has no loader when idle", () => {
    render(<WorkspaceMemberModal {...props} />);
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy");
  });
});

const nameInput = () => document.querySelector<HTMLInputElement>('input[name="name"]')!;
const role = { id: "r1", name: "Editor", systemKey: null } as never;
const gateCtl = { fail: false, release: () => undefined as void };
let gate: Promise<void> = Promise.resolve();

function Harness() {
  const [open, setOpen] = useState(true);
  const [loading, setLoading] = useState(false);
  return (
    <WorkspaceMemberModal
      {...props}
      roles={[role]}
      open={open}
      loading={loading}
      onClose={() => setOpen(false)}
      onSubmit={async () => {
        setLoading(true);
        try {
          await gate;
          if (gateCtl.fail) throw new Error("nope");
          setOpen(false);
        } catch {
          // error alert is shown by the mutation layer; the window stays open
        } finally {
          setLoading(false);
        }
      }}
    />
  );
}

describe("WorkspaceMemberModal save transitions", () => {
  it("shows loader and disabled footer while saving, then closes on success", async () => {
    gateCtl.fail = false;
    gate = new Promise<void>((resolve) => { gateCtl.release = resolve; });
    render(<Harness />);
    fireEvent.change(nameInput(), { target: { value: "Ann" } });
    fireEvent.change(document.querySelector('input[name="email"]')!, { target: { value: "ann@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true"));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.queryByText(/Processing/i)).toBeNull();
    gateCtl.release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the window open with the entered data and no loader on error", async () => {
    gateCtl.fail = true;
    gate = Promise.resolve();
    render(<Harness />);
    fireEvent.change(nameInput(), { target: { value: "Ann" } });
    fireEvent.change(document.querySelector('input[name="email"]')!, { target: { value: "ann@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(nameInput()).toHaveValue("Ann");
  });
});
