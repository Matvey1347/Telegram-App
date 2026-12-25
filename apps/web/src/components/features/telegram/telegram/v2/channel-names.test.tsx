import "@/components/ui/v2/dialog-test";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { sortChannels } from "./channel-figures";
import { testChannel } from "./channel-fixture";
import { ChannelMenuV2 } from "./channel-menu-v2";

const actions = { onSync: vi.fn(), onEditAnalysis: vi.fn(), onDeleteAnalysis: vi.fn(), onDelete: vi.fn(), onRefreshPublicData: vi.fn(), canEdit: true };

it("names a channel without its emoji and keeps the stored title", () => {
  const channel = testChannel("loud", { title: "💝 Листівки  щодня 💝" });
  render(<ChannelMenuV2 channel={channel} onOpen={vi.fn()} {...actions} />);
  expect(screen.getByRole("button", { name: "Actions for Листівки щодня" })).toBeInTheDocument();
  expect(channel.title).toBe("💝 Листівки  щодня 💝");
});

it("orders equal figures by the name that is shown, not by the emoji in front of it", () => {
  const channels = [testChannel("b", { title: "🔥 Яблуко" }), testChannel("a", { title: "Абрикос" })];
  expect(sortChannels(channels, "subscribers").map((channel) => channel.id)).toEqual(["a", "b"]);
});
