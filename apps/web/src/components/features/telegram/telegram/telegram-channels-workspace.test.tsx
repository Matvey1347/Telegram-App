import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { TelegramChannelsWorkspace } from "./telegram-channels-workspace";

const state = vi.hoisted(() => ({ v2: true, search: "", permissions: null as string[] | null, replace: vi.fn(), reads: vi.fn(), list: vi.fn() }));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.search),
  usePathname: () => "/telegram-channels",
  useRouter: () => ({ replace: state.replace }),
}));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => state.v2, SectionTabs: () => null }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: !state.permissions, permissionKeys: state.permissions ?? [] } } }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), setProgress: vi.fn(), clearProgress: vi.fn() }) }));
vi.mock("./channel-sync-scope-modal", async (original) => ({ ...await original<object>(), ChannelSyncScopeModal: () => null, WorkspaceChannelSyncModal: () => null }));
vi.mock("./telegram-channels-networks-panel", () => ({ NetworkFormModal: () => null, TelegramNetworksSection: () => null }));
vi.mock("./use-telegram-channels-workspace-reads", () => ({
  useTelegramChannelsWorkspaceReads: (input: unknown) => { state.reads(input); return { channels: [], networks: [] }; },
}));
vi.mock("./v2/channel-list-v2", () => ({ ChannelListV2: (props: unknown) => { state.list(props); return null; } }));

const show = () => render(<QueryClientProvider client={new QueryClient()}><TelegramChannelsWorkspace /></QueryClientProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  state.permissions = null;
  window.localStorage.clear();
  state.search = "tab=channels&lifecycle=archive";
});

it("shows the active channels for an old link to the archive in the new design", () => {
  state.v2 = true;
  show();
  expect(state.reads).toHaveBeenCalledWith(expect.objectContaining({ tab: "channels", lifecycleTab: "active" }));
  // Nothing may leave a channel in an archive that has no page.
  expect(state.list).toHaveBeenCalledWith(expect.objectContaining({ onArchive: undefined, onRestore: undefined }));
});

it.each(["accounts", "networks"])("opens the channels for an archive link without a tab after a visit to %s", (visited) => {
  state.v2 = true;
  state.search = "lifecycle=archive";
  window.localStorage.setItem("telegram-channels:last-tab", visited);
  show();
  expect(state.reads).toHaveBeenLastCalledWith(expect.objectContaining({ tab: "channels", lifecycleTab: "active" }));
  expect(state.list).toHaveBeenCalled();
  expect(state.replace).not.toHaveBeenCalled();
});

it("still returns to the last tab without an archive link, and an explicit tab wins over the archive", () => {
  state.v2 = true;
  state.search = "";
  window.localStorage.setItem("telegram-channels:last-tab", "networks");
  const { unmount } = show();
  expect(state.replace).toHaveBeenCalledWith("/telegram-channels?tab=networks", { scroll: false });
  unmount();
  state.search = "tab=networks&lifecycle=archive";
  show();
  expect(state.reads).toHaveBeenLastCalledWith(expect.objectContaining({ tab: "networks" }));
});

it("lets only a member who may edit channels open the settings", () => {
  state.v2 = true;
  state.permissions = ["channels.view"];
  const { unmount } = show();
  expect(state.list).toHaveBeenLastCalledWith(expect.objectContaining({ canEdit: false }));
  unmount();
  state.permissions = ["channels.view", "channels.editAny"];
  show();
  expect(state.list).toHaveBeenLastCalledWith(expect.objectContaining({ canEdit: true }));
});

it("does not delete a channel again while its deletion runs, also after another one was started", async () => {
  state.v2 = true;
  const running = new Map<string, { done: () => void; fail: () => void }>();
  const remove = vi.spyOn(telegramChannelsApi, "remove").mockImplementation((id) => new Promise((resolve, reject) => {
    running.set(id, { done: () => resolve({} as never), fail: () => reject(new Error("offline")) });
  }));
  show();
  const press = (id: string) => act(async () => (state.list.mock.lastCall![0] as { onDelete: (channel: object) => void }).onDelete({ id, title: `Channel ${id}` }));
  const sent = () => remove.mock.calls.map(([id]) => id);
  for (const id of ["a", "b", "a", "b"]) await press(id);
  expect(sent()).toEqual(["a", "b"]);
  // A failed deletion may be repeated; the other one is still running.
  await act(async () => running.get("a")!.fail());
  for (const id of ["b", "a", "a"]) await press(id);
  expect(sent()).toEqual(["a", "b", "a"]);
  await act(async () => { running.get("a")!.done(); running.get("b")!.done(); });
});

it("keeps the archive of the classic design", () => {
  state.v2 = false;
  show();
  expect(state.reads).toHaveBeenCalledWith(expect.objectContaining({ lifecycleTab: "archive" }));
});
