import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { TelegramChannel } from "@/lib/api";
import { networkKeys } from "@/lib/query-keys";
import { useLeadsDefaultChannels } from "./use-leads-default-channels";

const listOptions = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("@/lib/api")>(), telegramChannelNetworksApi: { listOptions },
}));

const channels = [{ id: "a" }, { id: "b" }] as TelegramChannel[];
const marked = (...ids: string[]) => [{ id: "n", isDefaultForLeads: true, channels: ids.map((id) => ({ id })) }];

beforeEach(() => listOptions.mockReset().mockResolvedValue(marked("b", "gone")));

function render(chosen: string[] = [], client = new QueryClient(), slotChannelId?: string) {
  return renderHook((props: { channels: TelegramChannel[]; draftId: string }) => {
    const [leads, setLeads] = useState(false);
    const [channelSelectionMode, setChannelSelectionMode] = useState<"network" | "channels">("network");
    const [selectedChannelIds, setSelectedChannelIds] = useState(chosen);
    const choose = useLeadsDefaultChannels({ leads, setLeads, draftId: props.draftId, channelSelectionMode, setChannelSelectionMode,
      selectedNetworkId: "", selectedChannelIds, setSelectedChannelIds, slotChannelId }, props.channels);
    return { choose, selectedChannelIds, setSelectedChannelIds };
  }, {
    initialProps: { channels, draftId: "draft" },
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

it("leaves channels chosen before the deal became a lead deal", async () => {
  const view = render(["a"]);
  act(() => view.result.current.choose(true));
  await act(async () => {});
  expect(view.result.current.selectedChannelIds).toEqual(["a"]);
});

it("waits for a fresh answer instead of the list kept from before", async () => {
  const client = new QueryClient();
  client.setQueryData(networkKeys.options(), marked("a"));
  const view = render([], client);
  act(() => view.result.current.choose(true));
  await waitFor(() => expect(view.result.current.selectedChannelIds).toEqual(["b"]));
});

it("fills the channels that arrive late, and only for the same draft", async () => {
  const view = render();
  view.rerender({ channels: [], draftId: "draft" });
  act(() => view.result.current.choose(true));
  await act(async () => {});
  view.rerender({ channels, draftId: "draft" });
  await waitFor(() => expect(view.result.current.selectedChannelIds).toEqual(["b"]));

  const other = render();
  act(() => other.result.current.choose(true));
  other.rerender({ channels, draftId: "restored" });
  await act(async () => {});
  expect(other.result.current.selectedChannelIds).toEqual([]);
});

it("keeps a selection changed by hand when the deal stops being a lead deal", async () => {
  const view = render();
  act(() => view.result.current.choose(true));
  await waitFor(() => expect(view.result.current.selectedChannelIds).toEqual(["b"]));
  act(() => view.result.current.setSelectedChannelIds(["a", "b"]));
  act(() => view.result.current.choose(false));
  expect(view.result.current.selectedChannelIds).toEqual(["a", "b"]);
});

it("grows the channel of a calendar place to its network, and takes it back", async () => {
  listOptions.mockResolvedValue(marked("a", "b"));
  const view = render(["b"], new QueryClient(), "b");
  act(() => view.result.current.choose(true));
  await waitFor(() => expect(view.result.current.selectedChannelIds).toEqual(["a", "b"]));
  act(() => view.result.current.choose(false));
  expect(view.result.current.selectedChannelIds).toEqual(["b"]);
});

it("keeps the channel of a calendar place that is outside the network", async () => {
  const view = render(["a"], new QueryClient(), "a");
  act(() => view.result.current.choose(true));
  await act(async () => {});
  expect(view.result.current.selectedChannelIds).toEqual(["a"]);
});
