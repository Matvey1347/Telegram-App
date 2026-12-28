import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { useLeadsDefaultChannels } from "./use-leads-default-channels";

const channels = [{ id: "a" }, { id: "b" }] as TelegramChannel[];
const marked = [{ id: "n", isDefaultForLeads: true, channels: [{ id: "b" }, { id: "gone" }] }] as unknown as TelegramChannelNetwork[];

function render(chosen: string[] = [], networks = marked) {
  return renderHook((props: { networks: TelegramChannelNetwork[]; draftId: string }) => {
    const [leads, setLeads] = useState(false);
    const [channelSelectionMode, setChannelSelectionMode] = useState<"network" | "channels">("network");
    const [selectedChannelIds, setSelectedChannelIds] = useState(chosen);
    const choose = useLeadsDefaultChannels({ leads, setLeads, draftId: props.draftId, channelSelectionMode, setChannelSelectionMode,
      selectedNetworkId: "", selectedChannelIds, setSelectedChannelIds }, props.networks, channels);
    return { choose, selectedChannelIds, setSelectedChannelIds };
  }, { initialProps: { networks, draftId: "draft" } });
}

it("leaves channels chosen before the deal became a lead deal", () => {
  const view = render(["a"]);
  act(() => view.result.current.choose(true));
  expect(view.result.current.selectedChannelIds).toEqual(["a"]);
});

it("fills the channels when the networks arrive late, and only for the same draft", () => {
  const view = render([], []);
  act(() => view.result.current.choose(true));
  view.rerender({ networks: marked, draftId: "draft" });
  expect(view.result.current.selectedChannelIds).toEqual(["b"]);

  const other = render([], []);
  act(() => other.result.current.choose(true));
  other.rerender({ networks: marked, draftId: "restored" });
  expect(other.result.current.selectedChannelIds).toEqual([]);
});

it("keeps a selection changed by hand when the deal stops being a lead deal", () => {
  const view = render();
  act(() => view.result.current.choose(true));
  act(() => view.result.current.setSelectedChannelIds(["a", "b"]));
  act(() => view.result.current.choose(false));
  expect(view.result.current.selectedChannelIds).toEqual(["a", "b"]);
});
