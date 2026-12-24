import "@/components/ui/v2/dialog-test";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { channelSpend } from "../channel-economics-summary";
import { ChannelCardV2, ChannelRowV2 } from "./channel-card-v2";
import { paybackOf, sortChannels } from "./channel-figures";
import { testChannel } from "./channel-fixture";
import { ChannelListV2 } from "./channel-list-v2";
import { ChannelsHeadV2 } from "./channels-head-v2";

vi.mock("./channel-window-v2", () => ({
  ChannelWindowV2: ({ channel }: { channel: { title: string } }) => <div role="dialog">{channel.title}</div>,
}));

const list = { loading: false, failed: false, archive: false, sort: "subscribers" as const, onSync: vi.fn(), onEditAnalysis: vi.fn(), onDeleteAnalysis: vi.fn() };
const text = (element: HTMLElement) => element.textContent!.replace(/\s/g, " ");

describe("ChannelCardV2", () => {
  it("shows people, payback, a price per format, content and autopilot", () => {
    render(<ChannelCardV2 channel={testChannel("1")} onOpen={vi.fn()} />);
    const card = text(screen.getByRole("button"));
    expect(card).toContain("1,200, −50 in 30 days");
    expect(card).toContain("Payback50%");
    expect(card).toContain("earned 500 ₴ of 1,000 ₴. To break even: 4 ads");
    expect(card).toContain("1/24120 ₴600 views");
    expect(card).toContain("2/48150.50 ₴750 views");
    expect(card).toContain("3/72175 ₴875 views");
    expect(card).toContain("Foreverno price1 of 3 posts");
    expect(card).toMatch(/content until Jan 10/);
    expect(card).toContain("autopilot on");
    expect(screen.getByRole("meter", { name: "Payback" })).toHaveAttribute("aria-valuenow", "50");
  });

  it("speaks Russian with the right plural", () => {
    render(<I18nProvider initialLocale="ru"><ChannelCardV2 channel={testChannel("1", {}, {}, { estimatedAdsRemaining: 22 })} onOpen={vi.fn()} /></I18nProvider>);
    expect(text(screen.getByRole("button"))).toContain("До окупаемости ещё 22 рекламы");
  });

  it("does not call missing or mixed-currency money a payback", () => {
    expect(paybackOf({ revenue: 5, purchasePrice: null, adSpend: 0, paybackPercent: null, estimatedAdsRemaining: 0, conversionUnavailable: false }).state).toBe("none");
    expect(paybackOf({ revenue: 5, purchasePrice: 10, adSpend: 0, paybackPercent: 50, estimatedAdsRemaining: 2, conversionUnavailable: true })).toMatchObject({ state: "unknown", earned: null, spent: 0 });
    expect(paybackOf(null).state).toBe("unknown");
    expect(channelSpend(-20, 50)).toBe(50);
  });

  it("warns about ending content first in the brief row", () => {
    const channel = testChannel("1", {}, { bookingSchedule: { lastScheduledAt: null, draftTotal: 0, pendingJoinRequests: null } });
    render(<ChannelRowV2 channel={channel} onOpen={vi.fn()} />);
    expect(screen.getByText("no content")).toHaveAttribute("data-tone", "low");
    expect(text(screen.getByRole("button"))).toContain("in 30 daysno content1/24");
  });
});

it("says that the planned content has already run out", () => {
  const day = new Date(Date.now() - 5 * 86_400_000).toISOString();
  render(<ChannelCardV2 channel={testChannel("1", {}, { bookingSchedule: { lastScheduledAt: day } })} onOpen={vi.fn()} />);
  expect(screen.getByText(/^content ran out /)).toHaveAttribute("data-tone", "low");
});

describe("ChannelListV2", () => {
  it("renders 100 channels without a query per card and opens one", async () => {
    // No QueryClientProvider: a card that mounted a query would throw.
    const channels = Array.from({ length: 100 }, (_, index) => testChannel(String(index)));
    render(<ChannelListV2 channels={channels} {...list} />);
    expect(text(screen.getByRole("heading"))).toBe("120,000 subscribers, 100 channels");
    await userEvent.click(screen.getByRole("button", { name: /^Channel 42/ }));
    expect(within(screen.getByRole("dialog")).getByText("Channel 42")).toBeInTheDocument();
  });

  it("orders by payback, decline and content, unknown payback last", () => {
    const channels = [
      testChannel("none", {}, {}, { paybackPercent: null, adSpend: 0 }),
      testChannel("low", {}, { bookingSchedule: { lastScheduledAt: null } }, { paybackPercent: 5 }),
      testChannel("high", {}, {}, { paybackPercent: 90 }),
    ];
    expect(sortChannels(channels, "payback").map((c) => c.id)).toEqual(["high", "low", "none"]);
    expect(sortChannels(channels, "content")[0].id).toBe("low");
  });
});

it("ranks payback by its exact value and rounds it only on the screen", () => {
  // Titles are in the opposite order, so a tie after rounding would sort them the wrong way.
  const channels = [testChannel("a", {}, {}, { paybackPercent: 12.6 }), testChannel("b", {}, {}, { paybackPercent: 13.4 })];
  expect(sortChannels(channels, "payback").map((c) => c.id)).toEqual(["b", "a"]);
  render(<ChannelCardV2 channel={channels[0]} onOpen={vi.fn()} />);
  expect(text(screen.getByRole("button"))).toContain("Payback13%");
  expect(screen.getByRole("meter", { name: "Payback" })).toHaveAttribute("aria-valuenow", "13");
});

describe("ChannelsHeadV2", () => {
  const head = { tab: "channels" as const, onTab: vi.fn(), lifecycle: "active" as const, onLifecycle: vi.fn(), archivedCount: 3, sort: "subscribers" as const, onSort: vi.fn(), onSyncAll: vi.fn() };

  it("keeps sorting, sync, archive, export and accounts in the window and hides adding without the permission", async () => {
    const onConnectAccount = vi.fn();
    const view = render(<ChannelsHeadV2 {...head} onExport={vi.fn()} onConnectAccount={onConnectAccount} />);
    expect(screen.queryByRole("button", { name: "Add channel" })).not.toBeInTheDocument();
    const open = () => userEvent.click(screen.getByRole("button", { name: "More" }));
    await open();
    expect(screen.getByRole("button", { name: "Sync all channels" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Export channels/ })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: /^Show archive\s*3$/ }));
    expect(head.onLifecycle).toHaveBeenCalledWith("archive");
    expect(screen.queryByRole("dialog")).toBeNull();
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Connect a Telegram account" }));
    expect(onConnectAccount).toHaveBeenCalledOnce();
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Payback" }));
    expect(head.onSort).toHaveBeenCalledWith("payback");
    view.rerender(<ChannelsHeadV2 {...head} sort="payback" />);
    await userEvent.click(screen.getByRole("button", { name: "first: payback" }));
    expect(head.onSort).toHaveBeenLastCalledWith("subscribers");
  });

  it("shows the archive as a filter that can be cleared", async () => {
    render(<ChannelsHeadV2 {...head} lifecycle="archive" onAdd={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "archive" }));
    expect(head.onLifecycle).toHaveBeenCalledWith("active");
  });
});

it("counts people from the audience snapshot first and never turns unknown into zero", () => {
  const snapshot = testChannel("snapshot", { currentSubscribersCount: null }, { audience: { subscribersCount: 12000 } });
  const unknown = testChannel("unknown", { currentSubscribersCount: null }, { audience: null, audienceTrend: null });
  expect(sortChannels([unknown, testChannel("small"), snapshot], "subscribers").map((c) => c.id)).toEqual(["snapshot", "small", "unknown"]);
  render(<ChannelListV2 {...list} channels={[snapshot, unknown]} />);
  expect(text(screen.getByRole("heading"))).toContain("12,000 subscribers");
  expect(text(screen.getByRole("button", { name: /Channel unknown/ }))).toContain("Channel unknownno data");
});
