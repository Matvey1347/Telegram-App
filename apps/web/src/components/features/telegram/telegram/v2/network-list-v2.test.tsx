import "@/components/ui/v2/dialog-test";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { testChannel } from "./channel-fixture";
import { NetworkListV2 } from "./network-list-v2";

vi.mock("./channel-window-v2", () => ({ ChannelWindowV2: ({ channel }: { channel: { title: string } }) => <p>window of {channel.title}</p> }));
vi.mock("../channel-traffic-attribution-modal", () => ({ TrafficAttributionModal: () => <p>sources window</p> }));
vi.mock("../telegram-performance-history-panel", () => ({ TelegramPerformanceHistoryPanel: () => <p>charts window</p> }));

const channels = ["1", "2", "3", "4", "5", "6"].map((id) => testChannel(id));
const economics = channels[0].preview!.financialSummary!.assetEconomics;
const trend = channels[0].preview!.audienceTrend;

function network(id: string, members: TelegramChannel[], extra: Record<string, unknown> = {}, summary: Record<string, unknown> = {}) {
  return {
    id, name: `Network ${id}`, description: "Invented", canEdit: true, canDelete: true, channels: members.map(({ id, title }) => ({ id, title, subscribersCount: 1200 })),
    summary: {
      channelsCount: members.length, totalSubscribers: 1200 * members.length, activeSubscribersEstimate: 100, totalPendingSubscribers: 0, pendingJoinRequestsCount: null, viewRate: 12.5, reactionRate: null,
      assetEconomics: economics, audienceTrend: trend,
      trafficAttribution: { currency: "UAH", acquired: 30, unsubscribed: 1240, sources: [{ id: "s" }], retainedSubscriberCost: 4, observedAudience: { ...trend, baselineAt: "2026-02-01T12:00:00Z", currentAt: "2026-03-01T12:00:00Z" } },
      ...summary,
    },
    ...extra,
  } as unknown as TelegramChannelNetwork;
}

const actions = { onOpen: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(), onSave: vi.fn() };
const channelActions = { onSync: vi.fn(), onEditAnalysis: vi.fn(), onDeleteAnalysis: vi.fn() };
const show = (networks: TelegramChannelNetwork[], openId?: string, loaded = channels) =>
  render(<NetworkListV2 networks={networks} loading={false} failed={false} saving={false} openId={openId} channels={loaded} channelActions={channelActions} {...actions} />);
const text = (element: HTMLElement) => element.textContent!.replace(/\s/g, " ");
const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
beforeEach(() => vi.clearAllMocks());

it("lists networks by size with people, unsubscribes and payback", async () => {
  show([network("small", channels.slice(0, 2)), network("big", channels)]);
  const [big, small] = screen.getAllByRole("button");
  expect(text(big)).toContain("+3Network big7,2006 channels−50 in 30 daysunsubscribed 1,240subscribers50% paid back");
  expect(text(small)).toContain("Network small2,400");
  await userEvent.click(small);
  expect(actions.onOpen).toHaveBeenCalledWith("small");
});

it("does not invent unsubscribes or payback without data", () => {
  show([network("1", channels.slice(0, 2), {}, { trafficAttribution: null, assetEconomics: undefined, audienceTrend: null })]);
  const row = text(screen.getByRole("button"));
  expect(row).not.toContain("unsubscribed");
  expect(row).toContain("no data");
});

it("links to the channel page while the channel list is not loaded", () => {
  show([network("1", channels.slice(0, 2))], "1", []);
  expect(screen.getByRole("link", { name: /^Channel 1/ })).toHaveAttribute("href", "/telegram/channels/1");
});

it("changes the channels of a network, but never leaves fewer than two", async () => {
  const net = network("1", channels.slice(0, 2));
  show([net], "1");
  expect(screen.queryByRole("button", { name: "Save channels" })).toBeNull();
  await click("Channel 2");
  expect(screen.getByText("A network needs at least two channels")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save channels" })).toBeNull();
  await click("Channel 3");
  await click("Save channels");
  expect(actions.onSave).toHaveBeenCalledWith(net, { telegramChannelIds: ["1", "3"] });
});

it("stores excluded channels for the system network and cannot delete it", async () => {
  const net = network("all", channels.slice(0, 5), { isSystem: true, canDelete: false, excludedTelegramChannelIds: ["6"] });
  show([net], "all");
  expect(screen.getByRole("button", { name: "Channel 6" })).toHaveAttribute("aria-pressed", "false");
  await click("Channel 1");
  await click("Save channels");
  expect(actions.onSave).toHaveBeenCalledWith(net, { excludedTelegramChannelIds: ["6", "1"] });
  expect(screen.queryByRole("button", { name: "Delete network" })).toBeNull();
});

it("hides editing and deleting without the permission", () => {
  show([network("1", channels.slice(0, 2), { canEdit: false, canDelete: false })], "1");
  expect(screen.queryByText("Change channels")).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete network" })).toBeNull();
});

it("asks before deleting and keeps the figures, sources, charts and page of the old card", async () => {
  const net = network("1", channels.slice(0, 2));
  show([net], "1");
  await click(/^Channel 1.*in 30 days/);
  expect(screen.getByText("window of Channel 1")).toBeInTheDocument();
  await click("Delete network");
  await userEvent.click(within(screen.getByRole("dialog", { name: /Delete the network/ })).getByRole("button", { name: "Delete" }));
  expect(actions.onDelete).toHaveBeenCalledWith(net);
  await click(/^Name, figures/);
  const figures = text(screen.getAllByRole("dialog").at(-1)!);
  expect(figures).toContain("Active readers100Waiting to joinno dataView rate12.5%Reaction rateno data");
  expect(figures).toContain("Earned500 ₴Spent1,000 ₴");
  expect(figures).toContain("Cost per active reader10 ₴CPM200 ₴");
  expect(figures).toContain("Unsubscribed1,240Paid request cost4 ₴");
  expect(screen.getByRole("link", { name: /^By channel/ })).toHaveAttribute("href", "/telegram-channel-networks/1");
  await click(/^Name, icon/);
  expect(actions.onEdit).toHaveBeenCalledWith(net);
  await click(/^Sources and links/);
  expect(await screen.findByText("sources window")).toBeInTheDocument();
  await click(/^Charts/);
  expect(await screen.findByText("charts window")).toBeInTheDocument();
});
