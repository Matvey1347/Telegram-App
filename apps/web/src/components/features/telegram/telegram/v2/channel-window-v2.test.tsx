import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Modal } from "@/components/ui/modal";
import { telegramPublicationSchedulesApi } from "@/lib/features/telegram/api-instance";
import { testChannel } from "./channel-fixture";
import { ChannelWindowV2 } from "./channel-window-v2";
import { TrafficBlockV2 } from "./traffic-block-v2";
import { useChannelText } from "./use-channel-text";

const session = vi.hoisted(() => ({ role: "OWNER" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", timezone: "Europe/Kyiv", access: { role: session.role, permissionKeys: [], featureIds: [] } } }) }));
vi.mock("@/lib/features/workspace/workspace-can", () => ({ workspaceCan: (access: { role: string }) => access.role === "OWNER" }));
vi.mock("../channel-settings-modal", () => ({
  ChannelSettingsModal: ({ initialTab, onClose }: { initialTab: string; onClose: () => void }) => <Modal open title={`settings ${initialTab}`} onClose={onClose}>form</Modal>,
}));
vi.mock("../channel-traffic-attribution-modal", () => ({ ChannelTrafficAttributionModal: () => <div>sources window</div> }));
vi.mock("../channel-performance-history-panel", () => ({ ChannelPerformanceHistoryPanel: () => <div>charts window</div> }));
vi.mock("../external-channel-ad-analysis", () => ({ ExternalChannelAdAnalysis: () => <div>ad analysis</div> }));

const actions = { onSync: vi.fn(), onEditAnalysis: vi.fn(), onDeleteAnalysis: vi.fn(), onArchive: vi.fn(), onRestore: vi.fn(), onDelete: vi.fn(), onRefreshPublicData: vi.fn() };
const onClose = vi.fn();
const show = (channel = testChannel("1"), props: Partial<typeof actions> = actions) => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ChannelWindowV2 channel={channel} onClose={onClose} onSync={actions.onSync} onEditAnalysis={actions.onEditAnalysis} onDeleteAnalysis={actions.onDeleteAnalysis} {...props} /></QueryClientProvider>);
  return screen.getAllByRole("dialog", { hidden: true })[0];
};
const text = (element: HTMLElement) => element.textContent!.replace(/\s/g, " ");
const tab = (name: string) => userEvent.click(screen.getByRole("button", { name }));
beforeEach(() => { vi.clearAllMocks(); session.role = "OWNER"; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("opens on the overview with payback, prices, today and selling", () => {
  const sheet = text(show());
  expect(sheet).toContain("1,200 subscribersbot connected, autopilot on");
  expect(sheet).toContain("earned 500 ₴ of 1,000 ₴");
  expect(sheet).toContain("Drafts2Waiting to join7");
  expect(screen.getByRole("link", { name: "Sell an ad" })).toHaveAttribute("href", expect.stringContaining("create-channel=1"));
});

it("keeps every action of the old menu and asks before deleting", async () => {
  const channel = testChannel("1");
  show(channel);
  await userEvent.click(screen.getByText("More actions"));
  expect(screen.getByRole("link", { name: "Channel posts" })).toHaveAttribute("href", expect.stringContaining("1"));
  expect(screen.getByRole("link", { name: "Full channel analytics" })).toHaveAttribute("href", "/telegram/channels/1");
  await userEvent.click(screen.getByRole("button", { name: "Sync" }));
  expect(actions.onSync).toHaveBeenCalledWith(channel);
  await userEvent.click(screen.getByRole("button", { name: "Archive" }));
  expect(actions.onArchive).toHaveBeenCalledWith("1");
  await userEvent.click(screen.getByRole("button", { name: "Delete channel" }));
  const question = within(screen.getByRole("dialog", { name: /Delete the channel/ }));
  await userEvent.click(question.getByRole("button", { name: "Keep" }));
  expect(actions.onDelete).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Delete channel" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(actions.onDelete).toHaveBeenCalledWith(channel);
});

it("hides selling, archiving and deleting without the permission", async () => {
  session.role = "MEMBER";
  show(testChannel("1"), { onSync: actions.onSync });
  await userEvent.click(screen.getByText("More actions"));
  for (const name of ["Archive", "Delete channel"]) expect(screen.queryByRole("button", { name })).toBeNull();
  expect(screen.queryByRole("link", { name: "Sell an ad" })).toBeNull();
});

it("gives an external channel its ad analysis and public refresh, an archived one its restore", async () => {
  show(testChannel("1", { adminLinks: [], username: "@example", archivedAt: null }, { canPostMessages: false, systemBotConnection: null }));
  expect(screen.getByText("ad analysis")).toBeInTheDocument();
  await userEvent.click(screen.getByText("More actions"));
  await userEvent.click(screen.getByRole("button", { name: "Refresh public data" }));
  expect(actions.onRefreshPublicData).toHaveBeenCalledWith("example");
  expect(screen.queryByRole("button", { name: "Sync" })).toBeNull();
});

it("restores an archived channel", async () => {
  show(testChannel("1", { archivedAt: "2026-01-01T00:00:00.000Z" }));
  await userEvent.click(screen.getByText("More actions"));
  await userEvent.click(screen.getByRole("button", { name: "Restore from archive" }));
  expect(actions.onRestore).toHaveBeenCalledWith("1");
  expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
});

it("shows the figures of the old card and says when there is no data", async () => {
  const sheet = show(testChannel("1", { adBaseCpm: 200, adBaseCurrency: "UAH" }, {
    trafficAttribution: { currency: "UAH", acquired: 30, unsubscribed: 12, sources: [{ id: "s" }], retainedSubscriberCost: 9, allTimePaid: { spend: 400, acquired: 120, retained: 100, averageSubscriberCost: 3.33, retainedSubscriberCost: 4 },
      attributionPeriod: { startsAt: "2026-01-20T12:00:00Z", endsAt: "2026-02-19T12:00:00Z" },
      observedAudience: { baselineAt: "2026-02-01T12:00:00Z", currentAt: "2026-03-01T12:00:00Z", metrics: { subscribers: { current: 1200, previous: 1250, absoluteChange: -50, percentChange: -4 }, pendingJoinRequests: { current: 27, previous: 20 } } } },
  }));
  await tab("Numbers");
  expect(text(sheet)).toContain("Subscribers in 30 days−50 (−4%)");
  expect(text(sheet)).toContain("Views in 24 hours−10%");
  expect(text(sheet)).toContain("Earned500 ₴Spent1,000 ₴");
  expect(text(sheet)).toContain("Cost per active readerno data");
  // Each group is under its own period: snapshots, the links' window, and all time for the cost.
  expect(text(sheet)).toMatch(/Audience change, Feb 1( 2026)? – Mar 1( 2026)?Subscribers−50Join requests\+7Total−43/);
  expect(text(sheet)).toMatch(/Where people come from, Jan 20( 2026)? – Feb 19( 2026)?Came through links\+30Lost12/);
  expect(text(sheet)).toContain("Paid ads, all timeCost per kept subscriber or request4 ₴");
  await userEvent.click(screen.getByRole("button", { name: /^Sources and links/ }));
  expect(await screen.findByText("sources window")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /^Charts/ }));
  expect(await screen.findByText("charts window")).toBeInTheDocument();
});

it("shows no dates for links without a period and no window cost as a lifetime one", async () => {
  const sheet = show(testChannel("1", {}, {
    trafficAttribution: { currency: "UAH", acquired: 30, unsubscribed: 12, sources: [{ id: "s" }], retainedSubscriberCost: 9, attributionPeriod: null,
      observedAudience: { baselineAt: "2026-02-01T12:00:00Z", currentAt: "2026-03-01T12:00:00Z", metrics: { subscribers: null } } },
  }));
  await tab("Numbers");
  expect(text(sheet)).toContain("Where people come fromCame through links+30");
  expect(text(sheet)).toContain("Cost per kept subscriber or requestno data");
});

it("opens each group of settings on its own part; Escape closes only that window", async () => {
  show();
  await tab("Settings");
  for (const [name, part] of [["Publishing", "bot"], ["Prices", "economics"], ["Economics", "economics"], ["Appearance and links", "appearance"], ["Sync", "sources"], ["Slots", "schedule"]]) {
    await userEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
    expect(await screen.findByText(`settings ${part}`)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText(`settings ${part}`)).toBeNull();
  }
  expect(onClose).not.toHaveBeenCalled();
});

/** Kyiv is UTC+2 in winter; the clock goes forward on March 29, 2026. */
const slot = (scheduledAt: string, state = "AVAILABLE", kind = "AD") => ({ slotId: scheduledAt, scheduledAt, state, kind });
const at = (now: string) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); };
const planned = () => testChannel("1", {}, { hasPublicationSchedule: true, bookingSchedule: { nextAvailableDate: "2026-01-21" } });
const freeTime = (value: string) => waitFor(() => expect(screen.getByText("Next free time").parentElement!.textContent).toBe(`Next free time${value}`));

it("names today's free ad time by the rule of the free-slot board, though the day already has posts", async () => {
  at("2026-01-20T09:30:00Z");
  const publication = { id: "p", channelId: "1", title: "Post", kind: "CONTENT", at: "2026-01-20T11:00:00.000Z", managedPostId: null };
  const read = vi.spyOn(telegramPublicationSchedulesApi, "dashboardCalendar").mockResolvedValue({
    adSlotsByChannel: { "1": [
      slot("2026-01-21T08:00:00.000Z"), slot("2026-01-20T18:30:00.000Z"),
      slot("2026-01-20T08:00:00.000Z"), slot("2026-01-20T10:00:00.000Z", "OCCUPIED"), slot("2026-01-20T10:30:00.000Z", "AVAILABLE", "CONTENT"),
      slot("2026-01-20T11:00:00.000Z"), slot("2026-01-20T12:00:00.000Z"), slot("2026-01-20T16:30:00.000Z"),
    ] },
    publications: [publication],
    // Sold for 14:00 and published three minutes later: the place it was sold for is taken.
    placements: [{ id: "ad", channelId: "1", title: "Ad", scheduledAt: "2026-01-20T12:00:00.000Z", publishedAt: "2026-01-20T12:03:00.000Z" }],
  } as never);
  show(planned());
  await freeTime("18:30");
  // Whole days of the workspace, not of UTC, today included.
  expect(read).toHaveBeenCalledWith(["1"], { from: "2026-01-19T22:00:00.000Z", to: "2026-02-02T22:00:00.000Z" });
});

it("looks two weeks of calendar days ahead over a clock change and names another day", async () => {
  at("2026-03-28T20:00:00Z");
  const read = vi.spyOn(telegramPublicationSchedulesApi, "dashboardCalendar").mockResolvedValue({
    adSlotsByChannel: { "1": [slot("2026-03-29T07:00:00.000Z")] }, publications: [], placements: [] } as never);
  show(planned());
  await freeTime("Mar 29, 10:00");
  expect(read).toHaveBeenCalledWith(["1"], { from: "2026-03-27T22:00:00.000Z", to: "2026-04-10T21:00:00.000Z" });
});

it("reads the slots alone without the right to the dashboard and says when nothing is free", async () => {
  at("2026-01-20T09:30:00Z");
  session.role = "MEMBER";
  const dashboard = vi.spyOn(telegramPublicationSchedulesApi, "dashboardCalendar");
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({ "1": [slot("2026-01-20T16:30:00.000Z", "OCCUPIED")] } as never);
  show(planned());
  await freeTime("none in 14 days");
  expect(dashboard).not.toHaveBeenCalled();
});

it("does not promise a free time without data", async () => {
  vi.spyOn(telegramPublicationSchedulesApi, "dashboardCalendar").mockRejectedValue(new Error("down"));
  show(planned());
  await freeTime("no data");
});

it("says that a channel without a schedule has none", async () => {
  show();
  await freeTime("schedule not chosen");
});

it("lists the prices and the chosen times of the schedule in the settings", async () => {
  const slots = [["a", "18:30"], ["b", "10:00"], ["c", "12:00"]].map(([id, time]) => ({ id, time, isActive: true }));
  vi.spyOn(telegramPublicationSchedulesApi, "getAssignment").mockResolvedValue({
    selectionMode: "SUBSET", selectedSlotIds: ["a", "b"], schedule: { name: "Usual day", slots } } as never);
  show(testChannel("1", {}, { hasPublicationSchedule: true }));
  await tab("Settings");
  expect(await screen.findByRole("button", { name: /Usual day: 10:00, 18:30$/ })).toBeInTheDocument();
  expect(text(screen.getByRole("button", { name: /^Prices/ }))).toBe("Prices120 ₴, 150.50 ₴, 175 ₴");
});

function WaitingWithoutHistory() {
  const traffic = { currency: "UAH", acquired: 0, unsubscribed: 0, sources: [], allTimePaid: null, attributionPeriod: null };
  return <TrafficBlockV2 traffic={traffic as never} trend={null} requests={7} text={useChannelText()} />;
}

it("has no change to report for waiting requests when there is nothing to compare with", () => {
  const { container } = render(<WaitingWithoutHistory />);
  expect(text(container)).toContain("Join requestsno data");
  expect(text(container)).not.toContain("+7");
});
