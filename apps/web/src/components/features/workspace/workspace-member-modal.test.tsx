import { render, screen } from "@testing-library/react";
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
