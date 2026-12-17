import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CampaignModal } from "./campaign-form-modal";

vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));
vi.mock("./promo-picker", () => ({ PromoPicker: () => null, usePromoChoices: () => ({ data: [] }) }));
vi.mock("./campaign-invite-links-select", () => ({ CampaignInviteLinksSelect: () => null }));
vi.mock("./campaign-creative-select", () => ({ CampaignCreativeSelect: () => null }));
vi.mock("@/hooks/use-workspace-modal-drafts", () => ({
  useWorkspaceModalDrafts: () => ({
    pendingDrafts: [],
    clearCurrentDraft: vi.fn(),
    continueDraft: vi.fn(),
    deleteDraft: vi.fn(),
    createNewDraft: vi.fn(),
  }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  accountsApi: { list: vi.fn().mockResolvedValue([]) },
  adCampaignsApi: { inviteLinkWindows: vi.fn().mockResolvedValue([]) },
  workspaceMembersApi: { select: vi.fn().mockResolvedValue([]) },
}));

const channels = [{ id: "c1", title: "Own channel" }];
const initial = { id: "a1", telegramChannelId: "c1", date: "2026-12-16" } as never;

function renderModal(props: { submitting?: boolean; onSubmit?: () => Promise<void> }) {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CampaignModal
        open
        title="Edit Campaign"
        channels={channels}
        initial={initial}
        onClose={onClose}
        onSubmit={props.onSubmit ?? vi.fn()}
        submitting={props.submitting}
      />
    </QueryClientProvider>,
  );
  return onClose;
}

describe("CampaignModal saving state", () => {
  it("shows the body loader and disables the footer while saving, without a Processing toast", () => {
    renderModal({ submitting: true });
    expect(screen.getByRole("status")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText(/Processing/)).toBeNull();
  });

  it("keeps Save/Cancel in the modal footer, outside the inert body, and Save still submits the form", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal({ onSubmit, submitting: true });
    const save = screen.getByRole("button", { name: "Save" });
    expect(save.closest("footer")).not.toBeNull();
    expect(save.closest("[inert]")).toBeNull();
    expect(save.getAttribute("form")).toBe(document.querySelector("form")?.id);
  });

  it("keeps the form values when the save fails", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("boom"));
    renderModal({ onSubmit });
    const title = screen.getByPlaceholderText("[date] // custom campaign name") as HTMLInputElement;
    fireEvent.change(title, { target: { value: "My campaign" } });
    await waitFor(() => expect(title.value).toBe("My campaign"));
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(title.value).toBe("My campaign");
    expect(screen.queryByRole("status")).toBeNull();
  });
});
