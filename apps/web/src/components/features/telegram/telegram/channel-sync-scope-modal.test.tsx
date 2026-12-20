import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramChannelKeys } from "@/lib/query-keys";
import {
  ChannelSyncScopeModal,
  DEFAULT_CHANNEL_SYNC_SELECTION,
  WorkspaceChannelSyncModal,
  syncSelectionFromChannel,
} from "./channel-sync-scope-modal";

const { clearProgress, pushToast, setProgress, syncWorkspaceChannels } =
  vi.hoisted(() => ({
    clearProgress: vi.fn(),
    pushToast: vi.fn(),
    setProgress: vi.fn(),
    syncWorkspaceChannels: vi.fn(),
  }));

vi.mock("@/lib/api", () => ({
  telegramChannelsApi: {
    syncWorkspaceChannelsWithProgress: syncWorkspaceChannels,
  },
}));

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ clearProgress, pushToast, setProgress }),
}));

describe("ChannelSyncScopeModal", () => {
  beforeEach(() => {
    window.localStorage.clear();
    pushToast.mockReset();
    setProgress.mockReset();
    clearProgress.mockReset();
    syncWorkspaceChannels.mockReset();
  });

  it("returns the selected workspace scope and disables an empty submission", async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    const onSubmit = vi.fn();
    const selection = {
      ...DEFAULT_CHANNEL_SYNC_SELECTION,
      syncIncludeInviteLinks: false,
    };

    const { rerender } = render(
      <ChannelSyncScopeModal
        open
        title="Sync all channels"
        description="Choose what to synchronize across workspace channels."
        helperText="One workspace operation is created."
        selection={selection}
        isSyncing={false}
        submitLabel="Sync all channels"
        onClose={vi.fn()}
        onSelectionChange={onSelectionChange}
        onSubmit={onSubmit}
      />,
    );

    await user.click(screen.getByRole("checkbox", { name: /invite links/i }));
    expect(onSelectionChange).toHaveBeenCalledWith({
      ...DEFAULT_CHANNEL_SYNC_SELECTION,
      syncIncludeInviteLinks: true,
    });

    rerender(
      <ChannelSyncScopeModal
        open
        title="Sync all channels"
        description="Choose what to synchronize across workspace channels."
        helperText="One workspace operation is created."
        selection={
          Object.fromEntries(
            Object.keys(DEFAULT_CHANNEL_SYNC_SELECTION).map((key) => [
              key,
              false,
            ]),
          ) as typeof DEFAULT_CHANNEL_SYNC_SELECTION
        }
        isSyncing={false}
        submitLabel="Sync all channels"
        onClose={vi.fn()}
        onSelectionChange={onSelectionChange}
        onSubmit={onSubmit}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Sync all channels" }),
    ).toBeDisabled();
  });

  it("keeps the per-channel full-sync action separate from the saved selection", async () => {
    const user = userEvent.setup();
    const onSyncAll = vi.fn();

    render(
      <ChannelSyncScopeModal
        open
        title="Sync Test"
        description="Choose what to sync for this channel."
        helperText="The saved scope is preselected."
        selection={DEFAULT_CHANNEL_SYNC_SELECTION}
        isSyncing={false}
        submitLabel="Sync selected"
        onClose={vi.fn()}
        onSelectionChange={vi.fn()}
        onSubmit={vi.fn()}
        onSyncAll={onSyncAll}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Sync all" }));
    expect(onSyncAll).toHaveBeenCalledOnce();
  });

  it("submits a one-off partial selection without saveSelection", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const selection = { ...DEFAULT_CHANNEL_SYNC_SELECTION, syncIncludeChannelStats: false };
    render(
      <ChannelSyncScopeModal
        open title="Sync Test" description="" helperText=""
        selection={selection} postLimit={75} isSyncing={false} submitLabel="Sync selected"
        onClose={vi.fn()} onSelectionChange={vi.fn()} onSubmit={onSubmit}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Sync selected" }));
    expect(onSubmit).toHaveBeenCalledWith({ ...selection, postLimit: 75 });
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("saveSelection");
  });

  it("edits the per-channel post count inside the Posts scope", () => {
    const onPostLimitChange = vi.fn();

    render(
      <ChannelSyncScopeModal
        open
        title="Sync Test"
        description="Choose what to sync."
        helperText="Saved per channel."
        selection={DEFAULT_CHANNEL_SYNC_SELECTION}
        postLimit={50}
        isSyncing={false}
        submitLabel="Sync selected"
        onClose={vi.fn()}
        onSelectionChange={vi.fn()}
        onPostLimitChange={onPostLimitChange}
        onSubmit={vi.fn()}
      />,
    );

    const input = screen.getByRole("spinbutton", { name: "Posts to sync" });
    fireEvent.change(input, { target: { value: "750" } });

    expect(onPostLimitChange).toHaveBeenLastCalledWith(750);
    expect(input).toHaveAttribute("max", "10000");
  });

  it("hydrates missing channel preferences with enabled defaults", () => {
    expect(
      syncSelectionFromChannel({
        syncIncludePublicInfo: false,
        syncIncludeInviteLinks: undefined,
      } as Parameters<typeof syncSelectionFromChannel>[0]),
    ).toEqual({
      ...DEFAULT_CHANNEL_SYNC_SELECTION,
      syncIncludePublicInfo: false,
    });
  });

  it("runs one aggregate workspace request and invalidates channel lists once", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    syncWorkspaceChannels.mockImplementation(async (_selection, onProgress) => {
      onProgress(
        {
          phase: "channel_progress",
          channelId: "channel-2",
          channelTitle: "Channel Two",
          message: "Saving invite links…",
          stageCurrent: 3,
          stageTotal: 8,
          successful: 1,
          failed: 0,
          skipped: 0,
        },
        2,
        100,
      );
      return {
        total: 100,
        successful: 99,
        failed: 1,
        skipped: 0,
        summary: "Synced 99/100 channels, 1 failed.",
      };
    });
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");

    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceChannelSyncModal open onClose={onClose} />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Sync all channels" }));

    await waitFor(() => expect(syncWorkspaceChannels).toHaveBeenCalledOnce());
    expect(syncWorkspaceChannels).toHaveBeenCalledWith(
      DEFAULT_CHANNEL_SYNC_SELECTION,
      expect.any(Function),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(invalidateQueries).toHaveBeenCalledTimes(3);
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["telegram-channels", "list"],
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["telegram-channel-traffic-attribution"],
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: telegramChannelKeys.cardLists(),
    });
    expect(pushToast).toHaveBeenCalledWith(
      "Synced 99/100 channels, 1 failed.",
      "info",
      8000,
    );
    expect(setProgress).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledTimes(1);
  });

  it("shows the body loader and disables the footer while the sync runs", async () => {
    const user = userEvent.setup();
    let resolve!: (value: unknown) => void;
    syncWorkspaceChannels.mockReturnValue(new Promise((r) => (resolve = r)));
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceChannelSyncModal open onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Sync all channels" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Close" })).toBeDisabled(),
    );
    expect(screen.getByRole("button", { name: /Sync all channels/ })).toBeDisabled();
    expect(pushToast).not.toHaveBeenCalled();
    expect(setProgress).not.toHaveBeenCalled();
    resolve({ total: 1, successful: 1, failed: 0, skipped: 0, summary: "ok" });
    await waitFor(() => expect(pushToast).toHaveBeenCalledTimes(1));
  });

  it("restores the previously selected workspace synchronization scope", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    const first = render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceChannelSyncModal open onClose={vi.fn()} />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("checkbox", { name: /invite links/i }));
    expect(
      screen.getByRole("checkbox", { name: /invite links/i }),
    ).not.toBeChecked();
    first.unmount();

    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceChannelSyncModal open onClose={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(
      screen.getByRole("checkbox", { name: /invite links/i }),
    ).not.toBeChecked();
    expect(screen.getByText("Selected: 7/8")).toBeInTheDocument();
  });

  it("keeps the workspace modal open and surfaces a failed aggregate request", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    syncWorkspaceChannels.mockRejectedValue({
      response: { data: { message: "No eligible channels" } },
    });
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceChannelSyncModal open onClose={onClose} />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Sync all channels" }));

    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith("No eligible channels", "error"),
    );
    expect(setProgress).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Sync all channels" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByRole("dialog", { name: "Sync all channels" }),
    ).toBeInTheDocument();
  });
});
