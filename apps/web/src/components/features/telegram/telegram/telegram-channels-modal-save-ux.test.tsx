import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ImportChannelModal } from "./telegram-channels-import-modal";
import { TelegramNetworkFormModal } from "./telegram-network-form-modal";
import { TelegramSyncChannelsReviewModal } from "./telegram-sync-channels-review-modal";

vi.mock("./telegram-entity-avatar", () => ({
  TelegramEntityAvatar: () => null,
}));

const busy = () => document.querySelector('[aria-busy="true"]');

describe("channel modals save UX", () => {
  it("import keeps the window and typed value after an error", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("boom"));
    render(
      <ImportChannelModal open onClose={vi.fn()} onSubmit={onSubmit} isSubmitting={false} />,
    );
    const input = screen.getByPlaceholderText(/@channel/);
    fireEvent.change(input, { target: { value: "@mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("@mine"));
    expect((input as HTMLInputElement).value).toBe("@mine");
    expect(busy()).toBeNull();
  });

  it("import clears the form on success and shows loader without Importing text while pending", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <ImportChannelModal open onClose={vi.fn()} onSubmit={onSubmit} isSubmitting={false} />,
    );
    const input = screen.getByPlaceholderText(/@channel/);
    fireEvent.change(input, { target: { value: "@ok" } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(""));
    rerender(
      <ImportChannelModal open onClose={vi.fn()} onSubmit={onSubmit} isSubmitting />,
    );
    expect(busy()).not.toBeNull();
    expect(screen.queryByText(/Importing/)).toBeNull();
    expect(screen.getByRole("button", { name: /Import/ })).toBeDisabled();
  });

  it("network form shows the body loader and disables the footer action while saving", () => {
    render(
      <TelegramNetworkFormModal
        network={{ name: "Net", channels: [{ id: "a" }, { id: "b" }] }}
        channels={[]}
        isSubmitting
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    expect(busy()).not.toBeNull();
    expect(screen.queryByText("Saving...")).toBeNull();
    expect(screen.getByRole("button", { name: /Save/ })).toBeDisabled();
  });

  it("sync review shows the loader while adding channels", () => {
    render(
      <TelegramSyncChannelsReviewModal
        account={{ photoUrl: null } as never}
        accountName="Acc"
        response={{ syncedChannels: [], availableChannels: [] } as never}
        isSaving
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        renderRoleBadge={() => null}
        renderNewCountBadge={() => null}
      />,
    );
    expect(busy()).not.toBeNull();
    expect(screen.queryByText("Adding...")).toBeNull();
  });
});
