import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChannelSyncScopeModal,
  DEFAULT_CHANNEL_SYNC_SELECTION,
  WorkspaceChannelSyncModal,
  syncSelectionFromChannel,
} from "./channel-sync-scope-modal";

const { pushToast, syncWorkspaceChannels, track } = vi.hoisted(() => ({
  pushToast: vi.fn(),
  syncWorkspaceChannels: vi.fn(),
  track: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  telegramChannelsApi: {
    syncWorkspaceChannelsJob: syncWorkspaceChannels,
  },
}));

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast }),
}));

vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track }),
}));

describe("ChannelSyncScopeModal", () => {
  beforeEach(() => {
    window.localStorage.clear();
    pushToast.mockReset();
    track.mockReset();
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

  it("hands the sync to a job and closes, so the page may be left", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const job = { id: "job-1", status: "QUEUED" };
    let answer!: (value: unknown) => void;
    syncWorkspaceChannels.mockReturnValue(new Promise((r) => (answer = r)));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WorkspaceChannelSyncModal open onClose={onClose} />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Sync all channels" }));
    // A second press while the server answers would only ask twice.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Sync all channels/ }),
      ).toBeDisabled(),
    );
    expect(onClose).not.toHaveBeenCalled();

    answer({ job, replayed: false });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(syncWorkspaceChannels).toHaveBeenCalledExactlyOnceWith(
      DEFAULT_CHANNEL_SYNC_SELECTION,
      expect.any(String),
    );
    expect(track).toHaveBeenCalledExactlyOnceWith(job);
    // Progress and outcome belong to the shared job layer.
    expect(pushToast).not.toHaveBeenCalled();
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

  it("keeps the workspace modal open and says why the job was refused", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    syncWorkspaceChannels.mockRejectedValue(
      Object.assign(new Error("refused"), {
        isAxiosError: true,
        response: {
          status: 400,
          data: { code: "BAD_REQUEST", message: "No eligible channels" },
        },
      }),
    );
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
    expect(track).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Sync all channels" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByRole("dialog", { name: "Sync all channels" }),
    ).toBeInTheDocument();
  });
});
