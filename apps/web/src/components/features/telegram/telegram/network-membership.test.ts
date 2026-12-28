import { beforeEach, expect, it, vi } from "vitest";
import type { TelegramChannelNetwork } from "@/lib/api";
import { reconcileNetworkUpdate } from "./network-membership";

const api = vi.hoisted(() => ({ get: vi.fn(), select: vi.fn(), fresh: false }));
vi.mock("@/lib/api", () => ({
  telegramChannelNetworksApi: { get: (id: string) => { expect(api.fresh).toBe(true); return api.get(id); } },
  telegramChannelsApi: { select: (params: unknown) => { expect(api.fresh).toBe(true); return api.select(params); } },
}));
vi.mock("@/lib/http/api-client", () => ({
  withFreshApiReads: async (run: () => Promise<unknown>) => { api.fresh = true; try { return await run(); } finally { api.fresh = false; } },
}));

const members = (...ids: string[]) => ({ id: "n", channels: ids.map((id) => ({ id, title: id })) }) as unknown as TelegramChannelNetwork;
const system = (...ids: string[]) => ({ id: "all", isSystem: true, channels: [], excludedTelegramChannelIds: ids }) as unknown as TelegramChannelNetwork;
beforeEach(() => vi.clearAllMocks());

it("keeps a channel that another editor added after this list was loaded", async () => {
  api.get.mockResolvedValue(members("a", "b", "theirs"));
  await expect(reconcileNetworkUpdate(members("a", "b"), { telegramChannelIds: ["a", "mine"] }))
    .resolves.toEqual({ telegramChannelIds: ["a", "theirs", "mine"] });
  expect(api.get).toHaveBeenCalledWith("n");
});

it("does not bring back a channel that another editor removed", async () => {
  api.get.mockResolvedValue(members("a", "c"));
  await expect(reconcileNetworkUpdate(members("a", "b", "c"), { telegramChannelIds: ["a", "b", "c", "mine"] }))
    .resolves.toEqual({ telegramChannelIds: ["a", "c", "mine"] });
});

it("leaves the channels alone when only the name changed", async () => {
  await expect(reconcileNetworkUpdate(members("a", "b"), { name: "New", telegramChannelIds: ["b", "a"] })).resolves.toEqual({ name: "New" });
  expect(api.get).not.toHaveBeenCalled();
});

it("merges the exclusions of the system network and drops the archived ones the API rejects", async () => {
  api.get.mockResolvedValue(system("old", "theirs", "archived"));
  api.select.mockResolvedValue([{ id: "old" }, { id: "theirs" }, { id: "mine" }]);
  await expect(reconcileNetworkUpdate(system("old", "archived"), { excludedTelegramChannelIds: ["archived", "mine"] }))
    .resolves.toEqual({ excludedTelegramChannelIds: ["theirs", "mine"] });
});
