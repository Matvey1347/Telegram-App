import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { Modal } from "@/components/ui/modal";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramPublicationSchedulesApi } from "@/lib/features/telegram/api-instance";
import { testChannel } from "./channel-fixture";
import { ChannelWindowV2 } from "./channel-window-v2";

const session = vi.hoisted(() => ({ role: "OWNER" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { timezone: "Europe/Kyiv", access: { role: session.role, permissionKeys: [], featureIds: [] } } }) }));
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

it("names the next free time of the day from the list, and the day alone when it is unknown", async () => {
  const slot = (scheduledAt: string, state: string) => ({ channelId: "1", scheduledAt, state });
  const availability = vi.spyOn(telegramAdSalesApi, "availability").mockResolvedValue({ slots: [
    slot("2090-01-10T16:30:00.000Z", "AVAILABLE"), slot("2090-01-10T08:00:00.000Z", "SOLD"), slot("2090-01-10T10:00:00.000Z", "AVAILABLE"),
  ] } as never);
  const channel = testChannel("1", {}, { bookingSchedule: { nextAvailableDate: "2090-01-10" } });
  const sheet = show(channel);
  expect(text(sheet)).toMatch(/Next free dayJan 10/);
  expect(await screen.findByText("Next free time")).toBeInTheDocument();
  expect(text(sheet)).toMatch(/Next free timeJan 10 2090, 12:00/);
  // The whole day of the workspace, not of UTC.
  expect(availability).toHaveBeenCalledWith({ from: "2090-01-09T22:00:00.000Z", to: "2090-01-10T22:00:00.000Z", channelIds: ["1"] });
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
