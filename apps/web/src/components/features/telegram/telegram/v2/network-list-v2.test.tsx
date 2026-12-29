import "@/components/ui/v2/dialog-test";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { I18nProvider } from "@/providers/i18n-provider";
import { testChannel } from "./channel-fixture";
import { TrafficBlockV2 } from "./traffic-block-v2";
import { useChannelText } from "./use-channel-text";
import { NetworkListV2 } from "./network-list-v2";

vi.mock("./channel-windows-v2", () => ({ ChannelWindowsV2: ({ channel, view }: { channel: { title: string }; view: string }) => <p>{view} of {channel.title}</p> }));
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
      trafficAttribution: { currency: "UAH", acquired: 30, unsubscribed: 1240, sources: [{ id: "s" }], retainedSubscriberCost: 9, allTimePaid: { spend: 400, acquired: 120, retained: 100, averageSubscriberCost: 3.33, retainedSubscriberCost: 4 }, attributionPeriod: { startsAt: "2026-01-20T12:00:00Z", endsAt: null }, observedAudience: { ...trend, baselineAt: "2026-02-01T12:00:00Z", currentAt: "2026-03-01T12:00:00Z" } },
      ...summary,
    },
    ...extra,
  } as unknown as TelegramChannelNetwork;
}

const actions = { onOpen: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(), onSave: vi.fn() };
const channelActions = { onSync: vi.fn(), onEditAnalysis: vi.fn(), onDeleteAnalysis: vi.fn() };
const show = (networks: TelegramChannelNetwork[], openId?: string, loaded = channels, candidates: { id: string; title: string }[] | undefined = channels) =>
  render(<NetworkListV2 networks={networks} loading={false} failed={false} saving={false} openId={openId} channels={loaded} candidates={candidates} channelActions={channelActions} {...actions} />);
const text = (element: HTMLElement) => element.textContent!.replace(/\s/g, " ");
const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
/** The channel in the list to choose from, not its row above. */
const choice = (name: string) => screen.getAllByRole("button", { name: new RegExp(`${name}$`) }).at(-1)!;
const openMembers = () => click("Network membership");
beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });

const rows = () => screen.getAllByRole("button").filter((button) => button.textContent!.includes("Network"));

it("shows full cards with the money and prices of the whole network", async () => {
  show([network("1", channels.slice(0, 2), {}, { pendingJoinRequestsCount: 1754 })]);
  const card = text(screen.getByRole("article"));
  expect(card).toContain("2,4001,754 requests");
  expect(card).toContain("Views: 12.5%");
  expect(card).toContain("Spent 1,000 ₴Earned 500 ₴Payback50%To break even4 ads");
  expect(card).toContain("24 hours120 ₴600 views");
  expect(card).toContain("2 channelslost 1,240, since Jan 20");
  await click("Network 1");
  expect(actions.onOpen).toHaveBeenCalledWith("1");
});

it("uses the network emoji in its preview and offers a default toggle", async () => {
  const net = network("1", channels.slice(0, 2), {
    iconPresentation: { type: "unicode", value: "🛰️", name: "Satellite" },
    isDefaultForVp: false,
    isDefaultForLeads: false,
  });
  show([net], "1");
  const card = within(screen.getByRole("article"));
  expect(card.getByText("🛰️")).toHaveClass("h-12", "w-12");
  expect(card.queryByText("2 channels")).toBeNull();
  const toggle = screen.getByRole("switch", { name: "Default network for mutual promotions" });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  await userEvent.click(toggle);
  expect(actions.onSave).toHaveBeenCalledWith(net, { isDefaultForVp: true });
  await userEvent.click(screen.getByRole("switch", { name: "Default network for lead deals" }));
  expect(actions.onSave).toHaveBeenCalledWith(net, { isDefaultForLeads: true });
});

it("hides the default toggle when the API omits the setting", () => {
  show([network("1", channels.slice(0, 2))], "1");
  expect(screen.queryByRole("switch", { name: "Default network for mutual promotions" })).toBeNull();
  expect(screen.getByRole("button", { name: "Network membership" })).toBeVisible();
});

it("says the full card in Russian, with no untranslated key", () => {
  render(<I18nProvider initialLocale="ru"><NetworkListV2 networks={[network("1", channels.slice(0, 2), {}, { pendingJoinRequestsCount: 89 })]} loading={false} failed={false} saving={false} channelActions={channelActions} {...actions} /></I18nProvider>);
  const page = text(document.body);
  expect(page).toContain("1 сеть");
  expect(page).toContain("89 заявок");
  expect(page).toContain("До окупаемости4 рекламы");
  expect(page).not.toContain("channelsV2.");
});

it("remembers the brief list", async () => {
  const first = show([network("1", channels.slice(0, 2))]);
  await click("Brief");
  expect(screen.queryByRole("article")).toBeNull();
  first.unmount();
  show([network("1", channels.slice(0, 2))]);
  expect(screen.queryByRole("article")).toBeNull();
  await click("Detailed");
  expect(screen.getByRole("article")).toBeInTheDocument();
});

it("lists networks by size with people, losses and payback", async () => {
  localStorage.setItem("v2:networks:brief", "1");
  show([network("small", channels.slice(0, 2)), network("big", channels)]);
  const [big, small] = rows();
  expect(text(big)).toContain("+3Network big7,2006 channels−50 in 30 dayslost 1,240, since Jan 20");
  expect(text(big)).toContain("subscribers50% paid back");
  expect(text(small)).toContain("Network small2,400");
  await userEvent.click(small);
  expect(actions.onOpen).toHaveBeenCalledWith("small");
});

it("does not invent losses or payback without data", () => {
  localStorage.setItem("v2:networks:brief", "1");
  show([network("1", channels.slice(0, 2), {}, { trafficAttribution: null, assetEconomics: undefined, audienceTrend: null })]);
  const [row] = rows().map(text);
  expect(row).not.toContain("lost");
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
  await openMembers();
  await userEvent.click(choice("Channel 2"));
  expect(screen.getByText("A network needs at least two channels")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save channels" })).toBeNull();
  await userEvent.click(choice("Channel 3"));
  await click("Save channels");
  expect(actions.onSave).toHaveBeenCalledWith(net, { telegramChannelIds: ["1", "3"] });
});

it("offers the network candidates, not what the Channels tab happens to list", async () => {
  const archivedTab = [testChannel("9", { archivedAt: "2026-01-01T00:00:00.000Z" })];
  // Channel 2 was archived after it joined: still a member, so it can be taken out.
  show([network("1", channels.slice(0, 2))], "1", archivedTab, [channels[0], channels[2]]);
  expect(screen.queryByRole("button", { name: "Channel 9" })).toBeNull();
  await openMembers();
  expect(choice("Channel 3")).toHaveAttribute("aria-pressed", "false");
  expect(choice("Channel 2")).toHaveAttribute("aria-pressed", "true");
});

it("stores excluded channels for the system network and cannot delete it", async () => {
  const net = network("all", channels.slice(0, 5), { name: "All", isSystem: true, canDelete: false, excludedTelegramChannelIds: ["6"] });
  show([net], "all");
  expect(screen.getByRole("dialog", { name: "All channels" })).toBeInTheDocument();
  await openMembers();
  expect(choice("Channel 6")).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(choice("Channel 1"));
  await click("Save channels");
  expect(actions.onSave).toHaveBeenCalledWith(net, { excludedTelegramChannelIds: ["1", "6"] });
  expect(screen.queryByRole("button", { name: "Delete network" })).toBeNull();
});

it("says the stored description of the system network in Russian, and keeps a typed one", () => {
  const about = "All own channels with analytics or financial activity";
  const inRussian = (description: string) => render(
    <I18nProvider initialLocale="ru">
      <NetworkListV2 networks={[network("all", channels.slice(0, 2), { name: "All", isSystem: true, description })]} loading={false} failed={false} saving={false}
        openId="all" channels={channels} candidates={channels} channelActions={channelActions} {...actions} />
    </I18nProvider>,
  );
  const view = inRussian(about);
  expect(screen.getByText("Свои каналы, где есть статистика или деньги")).toBeInTheDocument();
  expect(screen.queryByText(about)).toBeNull();
  view.unmount();
  inRussian("Мои главные");
  expect(screen.getByText("Мои главные")).toBeInTheDocument();
});

it("hides editing and deleting without the permission", () => {
  show([network("1", channels.slice(0, 2), { canEdit: false, canDelete: false })], "1");
  expect(screen.queryByRole("button", { name: "Network membership" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete network" })).toBeNull();
});

it("asks before deleting and keeps the figures, sources, charts and page of the old card", async () => {
  const net = network("1", channels.slice(0, 2));
  show([net], "1");
  await userEvent.click(screen.getAllByRole("button", { name: "Channel 1" })[0]);
  expect(screen.getByText("stats of Channel 1")).toBeInTheDocument();
  await click("Delete network");
  await userEvent.click(within(screen.getByRole("dialog", { name: /Delete the network/ })).getByRole("button", { name: "Delete" }));
  expect(actions.onDelete).toHaveBeenCalledWith(net);
  await click(/^Name, figures/);
  const figures = text(screen.getAllByRole("dialog").at(-1)!);
  expect(figures).toContain("Active readers100Waiting to joinno dataView rate12.5%Reaction rateno data");
  expect(figures).toContain("Earned500 ₴Spent1,000 ₴");
  expect(figures).toContain("Cost per active reader10 ₴CPM200 ₴");
  expect(figures).toMatch(/Audience change, Feb 1( 2026)? – Mar 1( 2026)?Subscribers−50/);
  expect(figures).toMatch(/Where people come from, since Jan 20( 2026)?Came through links\+30Lost1,240/);
  expect(figures).toContain("Paid ads, all timeCost per kept subscriber or request4 ₴");
  expect(screen.getByRole("link", { name: /^By channel/ })).toHaveAttribute("href", "/telegram-channel-networks/1");
  await click(/^Name, icon/);
  expect(actions.onEdit).toHaveBeenCalledWith(net);
  await click(/^Sources and links/);
  expect(await screen.findByText("sources window")).toBeInTheDocument();
  await click(/^Charts/);
  expect(await screen.findByText("charts window")).toBeInTheDocument();
});

function TrafficWithoutHistory() {
  const traffic = { currency: "UAH", acquired: 0, unsubscribed: 0, sources: [], allTimePaid: null, attributionPeriod: null };
  return <TrafficBlockV2 traffic={traffic as never} trend={null} text={useChannelText()} />;
}

it("has no change of join requests to report when there is nothing to compare with", () => {
  const { container } = render(<TrafficWithoutHistory />);
  expect(container.textContent).toContain("Join requestsno data");
});

it("shows both default labels on the network card and brief row", async () => {
  const net = network("1", channels.slice(0, 2), { isDefaultForVp: true, isDefaultForLeads: true });
  show([net]);
  expect(within(screen.getByRole("article")).getByText("MP")).toBeVisible();
  expect(within(screen.getByRole("article")).getByText("MP")).toHaveClass("bg-violet-950", "text-violet-300");
  expect(within(screen.getByRole("article")).getByText("MP").querySelector("svg.lucide-handshake")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Network 1" }).parentElement).toContainElement(within(screen.getByRole("article")).getByText("MP"));
  expect(within(screen.getByRole("article")).getByText("Leads")).toBeVisible();
  expect(within(screen.getByRole("article")).getByText("Leads")).toHaveClass("bg-emerald-950", "text-emerald-300");
  expect(within(screen.getByRole("article")).getByText("Leads").querySelector("svg.lucide-wallet")).not.toBeNull();
  await click("Brief");
  expect(screen.getByText("MP")).toBeVisible();
  expect(screen.getByText("Leads")).toBeVisible();
});

it("shows only the changed default switch as busy and can turn defaults off", async () => {
  const net = network("1", channels.slice(0, 2), { isDefaultForVp: true, isDefaultForLeads: true });
  const view = render(<NetworkListV2 networks={[net]} loading={false} failed={false} saving={false} openId="1" channels={channels} candidates={channels} channelActions={channelActions} {...actions} />);
  await userEvent.click(screen.getByRole("switch", { name: "Default network for mutual promotions" }));
  expect(actions.onSave).toHaveBeenCalledWith(net, { isDefaultForVp: false });
  view.rerender(<NetworkListV2 networks={[net]} loading={false} failed={false} saving pendingDefault="isDefaultForVp" openId="1" channels={channels} candidates={channels} channelActions={channelActions} {...actions} />);
  expect(screen.getByRole("switch", { name: "Default network for mutual promotions" })).toHaveAttribute("aria-busy", "true");
  expect(screen.getByRole("switch", { name: "Default network for lead deals" })).not.toHaveAttribute("aria-busy", "true");
});

it("uses a searchable channel multiselect to edit network membership", async () => {
  const net = network("1", channels.slice(0, 2));
  show([net], "1");
  await userEvent.click(screen.getByRole("button", { name: "Network membership" }));
  expect(screen.getByPlaceholderText("Search channels...")).toBeVisible();
  await userEvent.click(choice("Channel 3"));
  await click("Save channels");
  expect(actions.onSave).toHaveBeenCalledWith(net, { telegramChannelIds: ["1", "2", "3"] });
});
