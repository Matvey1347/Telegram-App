import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { accountKeys, telegramPostKeys } from "@/lib/query-keys";
import {
  ChannelSyncScopeModal,
  DurableChannelSyncScopeModal,
  DEFAULT_CHANNEL_SYNC_SELECTION,
  WorkspaceChannelSyncModal,
  syncSelectionFromChannel,
} from "./channel-sync-scope-modal";

const { clearProgress, pushToast, setProgress, syncWorkspaceChannels, listManual, getManual, admitManual, cancelManual, freshReads } =
  vi.hoisted(() => ({
    clearProgress: vi.fn(),
    pushToast: vi.fn(),
    setProgress: vi.fn(),
    syncWorkspaceChannels: vi.fn(),
    listManual: vi.fn(), getManual: vi.fn(), admitManual: vi.fn(), cancelManual: vi.fn(), freshReads: vi.fn((run: () => Promise<unknown>) => run()),
  }));

vi.mock("@/lib/api", () => ({
  accountApi: { shell: vi.fn() },
  withFreshApiReads: freshReads,
  telegramChannelsApi: {
    syncWorkspaceChannelsWithProgress: syncWorkspaceChannels,
    listManualSyncOperations: listManual, getManualSyncOperation: getManual, admitManualSyncOperation: admitManual, cancelManualSyncOperation: cancelManual,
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
    listManual.mockReset().mockResolvedValue([]); getManual.mockReset(); admitManual.mockReset(); cancelManual.mockReset();
    sessionStorage.clear();
    freshReads.mockClear();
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

  it("admits all eight default sections once and invalidates managed posts after recovery", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    queryClient.setQueryData(accountKeys.shell(), { id: "actor-1" });
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
    const sections = ["PUBLIC_INFO", "INVITE_LINKS", "HISTORICAL_POSTS", "POST_METRICS", "OLDER_METRICS", "BROADCAST_STATS", "MANAGED_POSTS", "AUDIENCE_SNAPSHOT"];
    const terminal = { id: "all-op", clientCommandId: "command", scope: "WORKSPACE", section: "SELECTION", sections, channelId: null, acceptedAt: "2026-12-06T10:00:00Z", updatedAt: "2026-12-06T10:01:00Z", status: "SUCCESS", total: 800, completed: 800, successful: 799, partial: 1, failed: 0, cancelled: 0, active: false, targets: [{id:"managed", channelId:"channel", channelTitle:"Managed fixture", section:"MANAGED_POSTS", status:"SUCCESS", processedPosts:3, reason:null}] };
    admitManual.mockResolvedValue(terminal);
    const modal = () => <AppShellWorkspaceContext.Provider value={{ workspaceId:"workspace-1", availableWorkspaces:[], onSwitchWorkspace:async () => undefined }}><QueryClientProvider client={queryClient}><WorkspaceChannelSyncModal open onClose={onClose} /></QueryClientProvider></AppShellWorkspaceContext.Provider>;
    const first = render(modal());
    await waitFor(() => expect(screen.getByRole("button", {name:"Sync all channels"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name:"Sync all channels"}));
    await waitFor(() => expect(admitManual).toHaveBeenCalledWith({workspaceId:"workspace-1",actorId:"actor-1"},expect.objectContaining({scope:"WORKSPACE",section:"SELECTION",sections})));
    await screen.findByText(/Managed fixture/);
    await waitFor(() => expect(invalidateQueries.mock.calls.some(([filter]) => filter?.predicate?.({queryKey:telegramPostKeys.managedLists("channel")} as never))).toBe(true));
    expect(onClose).not.toHaveBeenCalled();
    first.unmount();
    listManual.mockResolvedValue([terminal]); getManual.mockResolvedValue(terminal);
    render(modal());
    await screen.findByText(/Managed fixture/);
    expect(screen.getByText(/Posts processed: 3/)).toBeInTheDocument();
    expect(admitManual).toHaveBeenCalledOnce();
    expect(syncWorkspaceChannels).not.toHaveBeenCalled();
  });

  it("keeps a pending history request alive through modal rerenders", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(accountKeys.shell(), { id: "actor-1" });
    let resolveHistory!: (value: unknown[]) => void;
    let requestSignal!: AbortSignal;
    listManual.mockImplementation((_scope, signal: AbortSignal) => {
      requestSignal = signal;
      return new Promise(resolve => { resolveHistory = resolve; });
    });
    const modal = () => <AppShellWorkspaceContext.Provider value={{workspaceId:"workspace-1",availableWorkspaces:[],onSwitchWorkspace:async () => undefined}}><QueryClientProvider client={client}><WorkspaceChannelSyncModal open onClose={vi.fn()} /></QueryClientProvider></AppShellWorkspaceContext.Provider>;
    const view = render(modal());
    await waitFor(() => expect(listManual).toHaveBeenCalledOnce());
    view.rerender(modal());
    expect(requestSignal.aborted).toBe(false);
    const summary = {id:"restored",clientCommandId:"command",scope:"WORKSPACE",section:"MANAGED_POSTS",channelId:null,acceptedAt:"2026-12-06T10:00:00Z",updatedAt:"2026-12-06T10:01:00Z",status:"SUCCESS",total:1,completed:1,successful:1,partial:0,failed:0,cancelled:0,active:false};
    getManual.mockResolvedValue({...summary,targets:[{id:"target",channelId:"channel",channelTitle:"Recovered managed channel",section:"MANAGED_POSTS",status:"SUCCESS",processedPosts:1}]});
    await act(async () => resolveHistory([summary]));
    await screen.findByText("Recovered managed channel");
    expect(getManual).toHaveBeenCalledWith({workspaceId:"workspace-1",actorId:"actor-1"},"restored",expect.any(AbortSignal));
  });

  it("recovers public-only admission with one persisted UUID, closes independently and reads terminal history", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    queryClient.setQueryData(accountKeys.shell(), { id: "actor-1" });
    localStorage.setItem("telegram:workspace-channel-sync-selection:v1", JSON.stringify(
      Object.fromEntries(Object.keys(DEFAULT_CHANNEL_SYNC_SELECTION).map((key) => [key, key === "syncIncludePublicInfo"])),
    ));
    const onClose = vi.fn();
    const modal = () => (
      <AppShellWorkspaceContext.Provider value={{ workspaceId: "workspace-1", availableWorkspaces: [], onSwitchWorkspace: async () => undefined }}>
        <QueryClientProvider client={queryClient}><WorkspaceChannelSyncModal open onClose={onClose} /></QueryClientProvider>
      </AppShellWorkspaceContext.Provider>
    );
    const summary = {
      id: "op", clientCommandId: "", scope: "WORKSPACE", channelId: null, acceptedAt: "2026-12-06T10:00:00Z",
      updatedAt: "2026-12-06T10:00:00Z", status: "PENDING", total: 1, completed: 0, successful: 0,
      partial: 0, failed: 0, cancelled: 0, active: true,
    };
    const accepted = { ...summary, targets: [{ id: "target", channelId: "channel", channelTitle: "Fixture channel", status: "PENDING", subscribersCount: null, reason: null }] };
    admitManual.mockRejectedValueOnce(new Error("Lost admission response")).mockResolvedValueOnce(accepted);
    const first = render(modal());
    const submit = () => screen.getByRole("button", { name: "Sync public info in background" });
    await waitFor(() => expect(submit()).toBeEnabled());
    await user.click(submit());
    await waitFor(() => expect(admitManual).toHaveBeenCalledTimes(1));
    const command = admitManual.mock.calls[0][1] as { clientCommandId: string };
    expect(command.clientCommandId).toMatch(/^[0-9a-f-]{36}$/i);
    await screen.findByRole("alert");
    first.unmount();
    const second = render(modal());
    await waitFor(() => expect(submit()).toBeEnabled());
    await user.click(submit());
    await waitFor(() => expect(admitManual).toHaveBeenCalledTimes(2));
    expect(admitManual.mock.calls[1][1]).toEqual({ scope: "WORKSPACE", clientCommandId: command.clientCommandId });
    expect(syncWorkspaceChannels).not.toHaveBeenCalled();
    await screen.findByText("Fixture channel");
    expect(submit()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Close" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    second.unmount();

    const terminal = { ...summary, clientCommandId: command.clientCommandId, updatedAt: "2026-12-06T10:01:00Z",
      status: "SUCCESS", completed: 1, successful: 1, active: false };
    listManual.mockResolvedValue([terminal]);
    getManual.mockResolvedValue({ ...terminal, targets: [{ ...accepted.targets[0], status: "SUCCESS", subscribersCount: 567 }] });
    render(modal());
    await screen.findByText(/567/);
    expect(getManual).toHaveBeenCalledWith({ workspaceId: "workspace-1", actorId: "actor-1" }, "op", expect.any(AbortSignal));
    expect(admitManual).toHaveBeenCalledTimes(2);
    listManual.mockResolvedValue([]);
    act(() => { queryClient.setQueryData(accountKeys.shell(), { id: "actor-2" }); });
    await waitFor(() => expect(listManual).toHaveBeenLastCalledWith({ workspaceId: "workspace-1", actorId: "actor-2" }, expect.any(AbortSignal)));
    expect(screen.queryByText("Fixture channel")).not.toBeInTheDocument();
  });

  it("confirms a lost receipt from history and uses a fresh command for intentional resync", async () => {
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    qc.setQueryData(accountKeys.shell(), { id: "actor-1" });
    localStorage.setItem("telegram:workspace-channel-sync-selection:v1", JSON.stringify(
      Object.fromEntries(Object.keys(DEFAULT_CHANNEL_SYNC_SELECTION).map((key) => [key, key === "syncIncludePublicInfo"])),
    ));
    const modal = (
      <AppShellWorkspaceContext.Provider value={{ workspaceId: "workspace-1", availableWorkspaces: [], onSwitchWorkspace: async () => undefined }}>
        <QueryClientProvider client={qc}><WorkspaceChannelSyncModal open onClose={vi.fn()} /></QueryClientProvider>
      </AppShellWorkspaceContext.Provider>
    );
    admitManual.mockRejectedValueOnce(new Error("Lost 202"));
    const first = render(modal);
    await user.click(screen.getByRole("button", { name: "Sync public info in background" }));
    await screen.findByRole("alert");
    const oldCommand = (admitManual.mock.calls[0][1] as { clientCommandId: string }).clientCommandId;
    first.unmount();
    const finished = { id: "prior", scope: "WORKSPACE", channelId: null, clientCommandId: oldCommand,
      acceptedAt: "2026-12-06T10:00:00Z", updatedAt: "2026-12-06T10:01:00Z", status: "SUCCESS",
      total: 1, completed: 1, successful: 1, partial: 0, failed: 0, cancelled: 0, active: false };
    listManual.mockResolvedValue([finished]);
    getManual.mockResolvedValue({ ...finished, targets: [{ id: "target", channelId: "c", channelTitle: "Confirmed channel", status: "SUCCESS", subscribersCount: 8, reason: null }] });
    render(modal);
    await screen.findByText("Confirmed channel");
    admitManual.mockResolvedValueOnce({ ...finished, id: "new-operation", status: "PENDING", active: true, completed: 0, successful: 0, targets: [] });
    await user.click(screen.getByRole("button", { name: "Sync public info in background" }));
    await waitFor(() => expect(admitManual).toHaveBeenCalledTimes(2));
    const newCommand = (admitManual.mock.calls[1][1] as { clientCommandId: string }).clientCommandId;
    expect(newCommand).not.toBe(oldCommand);
  });

  it("keeps submission disabled while any synchronization is active even if older history is selected", async () => {
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    qc.setQueryData(accountKeys.shell(), { id: "actor-1" });
    localStorage.setItem("telegram:workspace-channel-sync-selection:v1", JSON.stringify(
      Object.fromEntries(Object.keys(DEFAULT_CHANNEL_SYNC_SELECTION).map((key) => [key, key === "syncIncludePublicInfo"])),
    ));
    const prior = { id: "prior", scope: "WORKSPACE", channelId: null, clientCommandId: "prior-command",
      acceptedAt: "2026-12-06T09:00:00Z", updatedAt: "2026-12-06T09:01:00Z", status: "SUCCESS",
      total: 1, completed: 1, successful: 1, partial: 0, failed: 0, cancelled: 0, active: false };
    const running = { ...prior, id: "running", clientCommandId: "running-command", status: "RUNNING", completed: 0, successful: 0, active: true,
      acceptedAt: "2026-12-06T10:00:00Z", updatedAt: "2026-12-06T10:00:00Z" };
    listManual.mockResolvedValue([running, prior]);
    getManual.mockImplementation((_scope, id) => Promise.resolve({ ...(id === "running" ? running : prior), targets: [] }));
    render(
      <AppShellWorkspaceContext.Provider value={{ workspaceId: "workspace-1", availableWorkspaces: [], onSwitchWorkspace: async () => undefined }}>
        <QueryClientProvider client={qc}><WorkspaceChannelSyncModal open onClose={vi.fn()} /></QueryClientProvider>
      </AppShellWorkspaceContext.Provider>
    );
    const history = await screen.findByRole("button", { name: "Synchronization history" });
    await user.click(history);
    await user.click(await screen.findByRole("option", { name: /Completed/ }));
    await screen.findByText("A synchronization is still running. Select its history item to view progress.");
    expect(screen.getByRole("button", { name: "Sync public info in background" })).toBeDisabled();
    expect(admitManual).not.toHaveBeenCalled();
  });

  it("admits a channel selection with its saved post limit before closing the form", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(accountKeys.shell(), { id: "actor-1" });
    const selection = Object.fromEntries(Object.keys(DEFAULT_CHANNEL_SYNC_SELECTION).map(key => [key, key === "syncIncludePublicInfo"])) as typeof DEFAULT_CHANNEL_SYNC_SELECTION;
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    admitManual.mockResolvedValue({ id: "channel-op", scope: "CHANNEL", channelId: "channel", section: "PUBLIC_INFO", saveSelection: true, postLimit: 61, clientCommandId: "command", acceptedAt: "2026-12-06T10:00:00Z", updatedAt: "2026-12-06T10:00:00Z", status: "PENDING", active: true, completed: 0, total: 1, successful: 0, partial: 0, failed: 0, cancelled: 0, targets: [] });
    render(<AppShellWorkspaceContext.Provider value={{ workspaceId: "workspace-1", availableWorkspaces: [], onSwitchWorkspace: async () => undefined }}>
      <QueryClientProvider client={client}><DurableChannelSyncScopeModal channelId="channel" open title="Sync channel" description="Select data" helperText="Save selection" selection={selection} postLimit={61} onSelectionChange={vi.fn()} isSyncing={false} submitLabel="Sync selected" onSubmit={onSubmit} onClose={onClose} /></QueryClientProvider>
    </AppShellWorkspaceContext.Provider>);
    await user.click(screen.getByRole("button", { name: "Sync selected" }));
    await waitFor(() => expect(admitManual).toHaveBeenCalledWith({workspaceId:"workspace-1",actorId:"actor-1"},expect.objectContaining({scope:"CHANNEL",channelId:"channel",section:"PUBLIC_INFO",saveSelection:true,postLimit:61})));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^Close$/ }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("admits public information and statistics as one durable operation", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    queryClient.setQueryData(accountKeys.shell(), { id: "actor-1" });
    localStorage.setItem("telegram:workspace-channel-sync-selection:v1", JSON.stringify(
      Object.fromEntries(Object.keys(DEFAULT_CHANNEL_SYNC_SELECTION).map(key => [key, ["syncIncludePublicInfo", "syncIncludeChannelStats"].includes(key)])),
    ));
    admitManual.mockResolvedValue({id:"mixed-op", clientCommandId:"mixed-command",scope:"WORKSPACE",section:"PUBLIC_INFO_AND_STATS",channelId:null,acceptedAt:"2026-12-06T10:00:00Z",updatedAt:"2026-12-06T10:01:00Z",status:"SUCCESS",total:2,completed:2,successful:2,partial:0,failed:0,cancelled:0,active:false,targets:[
      {id:"public",channelId:"channel",channelTitle:"Mixed fixture",section:"PUBLIC_INFO",status:"SUCCESS",subscribersCount:500,reason:null},
      {id:"stats",channelId:"channel",channelTitle:"Mixed fixture",section:"BROADCAST_STATS",status:"SUCCESS",subscribersCount:null,pointsUpserted:2,reason:null},
    ]});
    render(<AppShellWorkspaceContext.Provider value={{ workspaceId: "workspace-1", availableWorkspaces: [], onSwitchWorkspace: async () => undefined }}>
      <QueryClientProvider client={queryClient}><WorkspaceChannelSyncModal open onClose={vi.fn()} /></QueryClientProvider>
    </AppShellWorkspaceContext.Provider>);
    await user.click(screen.getByRole("button", { name: "Sync information and stats in background" }));
    await screen.findByText(/2 chart points/);
    expect(admitManual).toHaveBeenCalledWith({workspaceId:"workspace-1",actorId:"actor-1"},expect.objectContaining({scope:"WORKSPACE",section:"PUBLIC_INFO_AND_STATS"}));
    expect(syncWorkspaceChannels).not.toHaveBeenCalled();
    expect(screen.getByText("Channel information and stats · Completed")).toBeVisible();
  });

  it("restores the saved mixed metrics receipt with counts after reconnecting", async () => {
    const user = userEvent.setup();
    const makeClient = () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
      client.setQueryData(accountKeys.shell(), { id: "actor-1" });
      return client;
    };
    localStorage.setItem("telegram:workspace-channel-sync-selection:v1", JSON.stringify(
      Object.fromEntries(Object.keys(DEFAULT_CHANNEL_SYNC_SELECTION).map(key => [key, ["syncIncludeInviteLinks", "syncIncludeHistoricalPosts", "syncIncludePostMetrics", "syncIncludeOlderPosts", "syncIncludeAudienceSnapshot"].includes(key)])),
    ));
    const completed = { id: "metrics-op", clientCommandId: "metrics-command", scope: "WORKSPACE", section: "SELECTION", sections: ["INVITE_LINKS", "HISTORICAL_POSTS", "POST_METRICS", "OLDER_METRICS", "AUDIENCE_SNAPSHOT"], channelId: null, acceptedAt: "2026-12-06T10:00:00Z", updatedAt: "2026-12-06T10:01:00Z", status: "SUCCESS", total: 5, completed: 5, successful: 5, partial: 0, failed: 0, cancelled: 0, active: false, targets: [
      { id: "invite", channelId: "channel", channelTitle: "Metrics fixture", section: "INVITE_LINKS", status: "SUCCESS", processedLinks: 7, reason: null },
      { id: "history", channelId: "channel", channelTitle: "Metrics fixture", section: "HISTORICAL_POSTS", status: "SUCCESS", pointsUpserted: 5, reason: null },
      { id: "metrics", channelId: "channel", channelTitle: "Metrics fixture", section: "POST_METRICS", status: "SUCCESS", processedPosts: 61, reason: null },
      { id: "older", channelId: "channel", channelTitle: "Metrics fixture", section: "OLDER_METRICS", status: "SUCCESS", processedPosts: 0, reason: null },
      { id: "audience", channelId: "channel", channelTitle: "Metrics fixture", section: "AUDIENCE_SNAPSHOT", status: "SUCCESS", snapshotsCreated: 1, reason: null },
    ] };
    const mount = () => render(<AppShellWorkspaceContext.Provider value={{ workspaceId: "workspace-1", availableWorkspaces: [], onSwitchWorkspace: async () => undefined }}>
      <QueryClientProvider client={makeClient()}><WorkspaceChannelSyncModal open onClose={vi.fn()} /></QueryClientProvider>
    </AppShellWorkspaceContext.Provider>);
    admitManual.mockResolvedValue(completed);
    const first = mount();
    const submit = screen.getByRole("button", { name: "Sync all channels" });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    await screen.findByText(/Posts processed: 61/);
    expect(admitManual).toHaveBeenCalledWith({ workspaceId: "workspace-1", actorId: "actor-1" }, expect.objectContaining({ scope: "WORKSPACE", section: "SELECTION", sections: ["INVITE_LINKS", "HISTORICAL_POSTS", "POST_METRICS", "OLDER_METRICS", "AUDIENCE_SNAPSHOT"] }));
    first.unmount();
    listManual.mockResolvedValue([completed]);
    getManual.mockResolvedValue(completed);
    mount();
    await screen.findByText(/Posts processed: 61/);
    expect(screen.getByText(/5 chart points/)).toBeVisible();
    expect(screen.getByText(/Snapshots created: 1/)).toBeVisible();
    expect(screen.getByText(/Links processed: 7/)).toBeVisible();
    expect(screen.getByText("Selected sync sections · Completed")).toBeVisible();
    expect(admitManual).toHaveBeenCalledTimes(1);
    expect(syncWorkspaceChannels).not.toHaveBeenCalled();
  });

  it("admits the statistics-only selection with its own receipt and point count", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    queryClient.setQueryData(accountKeys.shell(), { id: "actor-1" });
    localStorage.setItem("telegram:workspace-channel-sync-selection:v1", JSON.stringify(
      Object.fromEntries(Object.keys(DEFAULT_CHANNEL_SYNC_SELECTION).map((key) => [key, key === "syncIncludeChannelStats"])),
    ));
    const completed = { id: "stats-op", clientCommandId: "stats-command", scope: "WORKSPACE", section: "BROADCAST_STATS",
      channelId: null, acceptedAt: "2026-12-06T10:00:00Z", updatedAt: "2026-12-06T10:01:00Z", status: "SUCCESS",
      total: 1, completed: 1, successful: 1, partial: 0, failed: 0, cancelled: 0, active: false,
      targets: [{ id: "stats-target", channelId: "channel", channelTitle: "Stats fixture", status: "SUCCESS", subscribersCount: null, pointsUpserted: 47, reason: null }],
    };
    admitManual.mockResolvedValue(completed);
    render(
      <AppShellWorkspaceContext.Provider value={{ workspaceId: "workspace-1", availableWorkspaces: [], onSwitchWorkspace: async () => undefined }}>
        <QueryClientProvider client={queryClient}><WorkspaceChannelSyncModal open onClose={vi.fn()} /></QueryClientProvider>
      </AppShellWorkspaceContext.Provider>
    );
    await user.click(screen.getByRole("button", { name: "Sync channel stats in background" }));
    await screen.findByText(/47 chart points/);
    expect(admitManual).toHaveBeenCalledWith({ workspaceId: "workspace-1", actorId: "actor-1" }, expect.objectContaining({
      scope: "WORKSPACE", section: "BROADCAST_STATS", clientCommandId: expect.any(String),
    }));
    expect(syncWorkspaceChannels).not.toHaveBeenCalled();
    expect(screen.getByText("Channel stats · Completed")).toBeInTheDocument();
    await waitFor(() => expect(freshReads).toHaveBeenCalled());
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

  it("keeps the workspace modal open when durable admission fails", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    admitManual.mockRejectedValue(new Error("No eligible channels"));
    const queryClient = new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
    queryClient.setQueryData(accountKeys.shell(), {id:"actor-1"});
    render(<AppShellWorkspaceContext.Provider value={{workspaceId:"workspace-1",availableWorkspaces:[],onSwitchWorkspace:async () => undefined}}><QueryClientProvider client={queryClient}><WorkspaceChannelSyncModal open onClose={onClose} /></QueryClientProvider></AppShellWorkspaceContext.Provider>);
    await waitFor(() => expect(screen.getByRole("button", {name:"Sync all channels"})).toBeEnabled());
    await user.click(screen.getByRole("button", {name:"Sync all channels"}));
    await screen.findByRole("alert");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", {name:"Sync all channels"})).toBeInTheDocument();
    expect(syncWorkspaceChannels).not.toHaveBeenCalled();
  });
});
