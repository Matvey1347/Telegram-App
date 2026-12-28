import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { expect, it, vi } from "vitest";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useTelegramChannelsWorkspaceReads } from "./use-telegram-channels-workspace-reads";

const { listWithCounts, select } = vi.hoisted(() => ({ listWithCounts: vi.fn(), select: vi.fn() }));
vi.mock("@/providers/finance-display-provider", () => ({ useFinanceValuationCurrency: () => "UAH" }));
vi.mock("@/lib/api", () => ({
  telegramChannelsApi: { listWithCounts, select },
  telegramChannelNetworksApi: { list: vi.fn(), listForDisplay: vi.fn().mockResolvedValue([]) },
  currenciesApi: { getSettings: vi.fn().mockResolvedValue({}), listLatestRates: vi.fn().mockResolvedValue([]) },
}));

it("renders cached channel requests immediately and saves the fresh count in the same cache", async () => {
  const client = new QueryClient();
  const key = [
    ...telegramChannelKeys.lifecycleList("active", true, "UAH"),
    "content-horizon-v2",
  ];
  const cached = { items: [{ id: "channel", pendingJoinRequestsCount: 5 }] };
  const fresh = { items: [{ id: "channel", pendingJoinRequestsCount: 12 }] };
  client.setQueryData(key, cached);
  let complete!: (value: typeof fresh) => void;
  listWithCounts.mockImplementationOnce(
    () =>
      new Promise<typeof fresh>((resolve) => {
        complete = resolve;
      }),
  );
  const { result, unmount } = renderHook(
    () =>
      useTelegramChannelsWorkspaceReads({
        tab: "channels",
        lifecycleTab: "active",
        networkFormOpen: false,
        editingNetwork: null,
        messageTemplatesOpen: false,
        exportOpen: false,
      }),
    {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );

  expect(result.current.channels).toEqual(cached.items);
  expect(listWithCounts).toHaveBeenCalledWith("active", true, true, "UAH");
  complete(fresh);
  await waitFor(() => expect(result.current.channels).toEqual(fresh.items));
  expect(client.getQueryData(key)).toEqual(fresh);
  unmount();
  client.clear();
});

it("reads active channels for an open network even when the Channels tab shows the archive", async () => {
  listWithCounts.mockReset().mockResolvedValue({ items: [{ id: "active" }] });
  select.mockResolvedValue([{ id: "active", title: "Active" }]);
  const client = new QueryClient();
  const { result, unmount } = renderHook(
    () => useTelegramChannelsWorkspaceReads({
      tab: "networks", lifecycleTab: "archive", networkFormOpen: false, editingNetwork: null, networkOpen: true, messageTemplatesOpen: false, exportOpen: false,
    }),
    { wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider> },
  );
  await waitFor(() => expect(result.current.networkCandidates).toEqual([{ id: "active", title: "Active" }]));
  expect(select).toHaveBeenCalledWith({ owned: true });
  expect(listWithCounts.mock.calls.map(([lifecycle]) => lifecycle)).toEqual(["active"]);
  unmount();
  client.clear();
});
