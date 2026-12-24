import { render } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { TelegramChannelsWorkspace } from "./telegram-channels-workspace";

const state = vi.hoisted(() => ({ v2: true, search: "", replace: vi.fn(), reads: vi.fn(), list: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.search),
  usePathname: () => "/telegram-channels",
  useRouter: () => ({ replace: state.replace }),
}));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => state.v2, SectionTabs: () => null }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("./channel-sync-scope-modal", async (original) => ({ ...await original<object>(), ChannelSyncScopeModal: () => null, WorkspaceChannelSyncModal: () => null }));
vi.mock("./telegram-channels-networks-panel", () => ({ NetworkFormModal: () => null, TelegramNetworksSection: () => null }));
vi.mock("./use-telegram-channels-workspace-reads", () => ({
  useTelegramChannelsWorkspaceReads: (input: unknown) => { state.reads(input); return { channels: [], networks: [] }; },
}));
vi.mock("./use-telegram-channels-workspace-mutations", () => ({
  useTelegramChannelsWorkspaceMutations: () => new Proxy({}, { get: () => ({ mutate: vi.fn(), isPending: false }) }),
}));
vi.mock("./v2/channel-list-v2", () => ({ ChannelListV2: (props: unknown) => { state.list(props); return null; } }));

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  state.search = "tab=channels&lifecycle=archive";
});

it("shows the active channels for an old link to the archive in the new design", () => {
  state.v2 = true;
  render(<TelegramChannelsWorkspace />);
  expect(state.reads).toHaveBeenCalledWith(expect.objectContaining({ tab: "channels", lifecycleTab: "active" }));
  // Nothing may leave a channel in an archive that has no page.
  expect(state.list).toHaveBeenCalledWith(expect.objectContaining({ onArchive: undefined, onRestore: undefined }));
});

it.each(["accounts", "networks"])("opens the channels for an archive link without a tab after a visit to %s", (visited) => {
  state.v2 = true;
  state.search = "lifecycle=archive";
  window.localStorage.setItem("telegram-channels:last-tab", visited);
  render(<TelegramChannelsWorkspace />);
  expect(state.reads).toHaveBeenLastCalledWith(expect.objectContaining({ tab: "channels", lifecycleTab: "active" }));
  expect(state.list).toHaveBeenCalled();
  expect(state.replace).not.toHaveBeenCalled();
});

it("still returns to the last tab without an archive link, and an explicit tab wins over the archive", () => {
  state.v2 = true;
  state.search = "";
  window.localStorage.setItem("telegram-channels:last-tab", "networks");
  const { unmount } = render(<TelegramChannelsWorkspace />);
  expect(state.replace).toHaveBeenCalledWith("/telegram-channels?tab=networks", { scroll: false });
  unmount();
  state.search = "tab=networks&lifecycle=archive";
  render(<TelegramChannelsWorkspace />);
  expect(state.reads).toHaveBeenLastCalledWith(expect.objectContaining({ tab: "networks" }));
});

it("keeps the archive of the classic design", () => {
  state.v2 = false;
  render(<TelegramChannelsWorkspace />);
  expect(state.reads).toHaveBeenCalledWith(expect.objectContaining({ lifecycleTab: "archive" }));
});
