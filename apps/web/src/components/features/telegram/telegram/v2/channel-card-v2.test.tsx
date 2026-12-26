import "@/components/ui/v2/dialog-test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { ChannelEconomicsSummary, channelSpend } from "../channel-economics-summary";
import { getOverallChannelSettingsCompletion } from "../channel-settings-completion";
import { ChannelCardV2, ChannelRowV2 } from "./channel-card-v2";
import { paybackOf, sortChannels } from "./channel-figures";
import { testChannel } from "./channel-fixture";
import { ChannelListV2 } from "./channel-list-v2";
import { ChannelAvatarV2 } from "./channel-parts";
import { ChannelsHeadV2 } from "./channels-head-v2";

vi.mock("./channel-windows-v2", () => ({
  ChannelWindowsV2: ({ channel, view }: { channel: { title: string }; view: string }) => <p>{view} of {channel.title}</p>,
}));

const actions = { onSync: vi.fn(), onEditAnalysis: vi.fn(), onDeleteAnalysis: vi.fn(), onDelete: vi.fn(), onRefreshPublicData: vi.fn(), canEdit: true };
const list = { loading: false, failed: false, sort: "subscribers" as const, ...actions };
const card = (channel = testChannel("1"), onOpen = vi.fn(), props: Partial<typeof actions> = actions) => {
  render(<ChannelCardV2 channel={channel} onOpen={onOpen} onSync={actions.onSync} onEditAnalysis={actions.onEditAnalysis} onDeleteAnalysis={actions.onDeleteAnalysis} {...props} />);
  return screen.getByRole("article");
};
const openMenu = () => userEvent.click(screen.getByRole("button", { name: "Actions for Channel 1" }));
const items = () => screen.getAllByRole("menuitem").map((item) => item.textContent);
const text = (element: HTMLElement) => element.textContent!.replace(/\s/g, " ");

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });

describe("ChannelCardV2", () => {
  it("shows people, requests, reactions, payback, three prices, content and autopilot", () => {
    const shown = text(card());
    expect(shown).toContain("1,200");
    expect(shown).toContain("7 requests");
    expect(shown).toContain("−50 in 30 days");
    expect(shown).toContain("Views: 12.5%Reactions: 1.4%");
    expect(shown).toContain("Spent 1,000 ₴Earned 500 ₴Payback50%To break even4 ads");
    expect(shown).toContain("24 hours120 ₴600 views48 hours150.5 ₴750 viewsNo deletionno price1 of 3 posts");
    expect(shown).not.toMatch(/72|Forever|1\/24|2\/48/);
    expect(shown).toMatch(/content until Jan 10/);
    expect(shown).toContain("autopilot on");
    expect(screen.getByRole("meter", { name: "Payback" })).toHaveAttribute("aria-valuenow", "50");
  });

  it("speaks Russian with the right plural", () => {
    render(<I18nProvider initialLocale="ru"><ChannelCardV2 channel={testChannel("1", {}, {}, { estimatedAdsRemaining: 22 })} onOpen={vi.fn()} {...actions} /></I18nProvider>);
    const shown = text(screen.getByRole("article"));
    expect(shown).toContain("До окупаемости22 рекламы");
    expect(shown).toMatch(/24 часа.*48 часов.*Без удаления/);
  });

  it("prices a post without deletion by the number of the classic card", () => {
    const formatPricing = { currency: "UAH", cpm: 200, h24: null, h48: null, h72: null, permanent: { estimatedPrice: 134.94, expectedViews: 675, postsSampleCount: 4, dataQuality: "READY" } };
    const channel = testChannel("1", {}, {}, { formatPricing });
    render(<ChannelEconomicsSummary channel={channel} />);
    const classic = text(document.body);
    expect(classic).toContain("134.9 UAH");
    cleanup();
    expect(text(card(channel))).toContain("No deletion134.9 ₴675 views");
  });

  it("does not show requests, rates or a price it has no data for", () => {
    const shown = text(card(testChannel("1", {}, { audience: null, bookingSchedule: null }, { formatPricing: null })));
    expect(shown).not.toMatch(/Waiting|Views|Reactions|hours/);
  });

  it("says spent and earned by colour, with the words for a hover and a screen reader", () => {
    card();
    expect(screen.getByText("1,000 ₴")).toHaveAttribute("data-tone", "bad");
    expect(screen.getByText("500 ₴")).toHaveAttribute("data-tone", "good");
    expect(screen.getByText("Spent")).toHaveClass("sr-only");
    expect(screen.getByText("Earned")).toHaveClass("sr-only");
    expect(screen.getByTitle("Earned")).toHaveTextContent("500 ₴");
  });

  it("keeps no empty line for sums that are not known", () => {
    const shown = text(card(testChannel("1", {}, {}, { conversionUnavailable: true })));
    expect(shown).toContain("Paybackno data");
    expect(shown).not.toMatch(/Spent|Earned/);
    expect(screen.getByText("Payback").parentElement?.previousElementSibling).toBeNull();
  });

  it("leaves out the ads left once the channel has paid back", () => {
    const shown = text(card(testChannel("1", {}, {}, { paybackPercent: 120, estimatedAdsRemaining: 0 })));
    expect(shown).toContain("Payback120%");
    expect(shown).not.toContain("To break even");
  });

  it("names the channel without its emoji on the card and in the brief row", () => {
    const channel = testChannel("1", { title: "💝 Листівки" });
    card(channel);
    expect(screen.getByRole("button", { name: "Листівки" })).toHaveAttribute("title", "Листівки");
    cleanup();
    render(<ChannelRowV2 channel={channel} onOpen={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Листівки" })).toBeInTheDocument();
  });

  it("says that nothing was invested, without a bar or ads left", () => {
    render(<I18nProvider initialLocale="ru"><ChannelCardV2 channel={testChannel("1", {}, {}, { paybackPercent: null, adSpend: 0 })} onOpen={vi.fn()} {...actions} /></I18nProvider>);
    expect(text(screen.getByRole("article"))).toContain("Окупаемостьвложений не было");
  });

  it("says on hover, tap and Enter what the money was spent on", async () => {
    card(testChannel("1", {}, {}, { adSpend: 1000, purchasePrice: 2400 }));
    const spent = screen.getByRole("button", { name: /^Spent/ });
    expect(spent).toHaveTextContent("3,400 ₴");
    expect(document.body).not.toHaveTextContent("Buying the channel");
    await userEvent.hover(spent);
    expect(text(document.body)).toContain("Spent3,400 ₴Advertising1,000 ₴Buying the channel2,400 ₴");
    await userEvent.unhover(spent);
    expect(spent).toHaveAttribute("aria-expanded", "false");
    await userEvent.pointer({ keys: "[TouchA]", target: spent });
    expect(spent).toHaveAttribute("aria-expanded", "true");
    await userEvent.pointer({ keys: "[TouchA]", target: spent });
    expect(spent).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(spent);
    expect(spent).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(spent).toHaveAttribute("aria-expanded", "false");
    spent.focus();
    await userEvent.keyboard("{Enter}");
    expect(spent).toHaveAttribute("aria-expanded", "true");
  });

  it("says why the money may be incomplete and nothing about old statistics", () => {
    const sourceHealth = { syncIncludeChannelStats: { isStale: true, autoSyncEnabled: true } };
    const shown = text(card(testChannel("1", { sourceHealth }, {}, { conversionUnavailable: true })));
    expect(shown).toContain("Some revenue cannot be converted to UAH: the exchange rate is missing.");
    expect(shown).not.toContain("out of date");
  });

  it("opens the statistics from the card and the settings from the setup progress", async () => {
    const onOpen = vi.fn();
    const channel = testChannel("1");
    card(channel, onOpen);
    await userEvent.click(screen.getByRole("button", { name: "Channel 1" }));
    expect(onOpen).toHaveBeenLastCalledWith(channel, "stats");
    const percent = getOverallChannelSettingsCompletion(channel).percent;
    await userEvent.click(screen.getByRole("button", { name: `Channel setup ${percent}%. Open settings` }));
    expect(onOpen).toHaveBeenLastCalledWith(channel, "settings");
  });

  it("offers three windows and, under a line, deleting only", async () => {
    const onOpen = vi.fn();
    const channel = testChannel("1", { username: "@example" });
    card(channel, onOpen);
    await openMenu();
    expect(items()).toEqual(["Statistics", "Traffic sources", "Channel settings", "Delete channel"]);
    expect(screen.getByRole("separator").previousElementSibling).toHaveTextContent("Channel settings");
    for (const [name, view] of [["Statistics", "stats"], ["Traffic sources", "sources"], ["Channel settings", "settings"]]) {
      await userEvent.click(screen.getByRole("menuitem", { name }));
      expect(onOpen).toHaveBeenLastCalledWith(channel, view);
      expect(screen.queryByRole("menu")).toBeNull();
      await openMenu();
    }
  });

  it("walks the menu by the keyboard and gives the focus back to its button", async () => {
    const onOpen = vi.fn();
    card(testChannel("1"), onOpen);
    const dots = screen.getByRole("button", { name: "Actions for Channel 1" });
    dots.focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("menuitem", { name: "Statistics" })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: "Delete channel" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onOpen).toHaveBeenCalledWith(expect.anything(), "sources");
    expect(dots).toHaveFocus();
    await userEvent.keyboard("{Enter}{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(dots).toHaveFocus();
  });

  it("asks before deleting, and does not offer what the member may not do", async () => {
    const channel = testChannel("1");
    card(channel);
    const askDelete = async () => { await openMenu(); await userEvent.click(screen.getByRole("menuitem", { name: "Delete channel" })); };
    await askDelete();
    await userEvent.click(within(screen.getByRole("dialog", { name: /Delete the channel/ })).getByRole("button", { name: "Keep" }));
    expect(actions.onDelete).not.toHaveBeenCalled();
    await askDelete();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(actions.onDelete).toHaveBeenCalledWith(channel);
    cleanup();
    card(testChannel("1", {}, { canPostMessages: false }), vi.fn(), { onDelete: undefined });
    await openMenu();
    expect(items()).toEqual(["Statistics", "Traffic sources"]);
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("only shows the setup progress to a member who may not edit channels", () => {
    const channel = testChannel("1");
    card(channel, vi.fn(), { canEdit: false });
    const { percent } = getOverallChannelSettingsCompletion(channel);
    expect(screen.getByRole("img", { name: `Channel setup ${percent}%` })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Channel setup/ })).toBeNull();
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
    expect(text(document.body)).toContain("in 30 daysno content24 h: 120 ₴");
  });
});

it("says that the planned content has already run out", () => {
  const day = new Date(Date.now() - 5 * 86_400_000).toISOString();
  render(<ChannelCardV2 channel={testChannel("1", {}, { bookingSchedule: { lastScheduledAt: day } })} onOpen={vi.fn()} {...actions} />);
  expect(screen.getByText(/^content ran out /)).toHaveAttribute("data-tone", "low");
});

describe("ChannelListV2", () => {
  it("packs the cards by height and keeps the sorted order for the Tab key", () => {
    render(<ChannelListV2 channels={["1", "2", "3", "4"].map((id) => testChannel(id))} {...list} />);
    const cards = screen.getAllByRole("article");
    expect(cards.map((item) => within(item).getByRole("button", { name: /^Channel \d$/ }).textContent)).toEqual(["Channel 1", "Channel 2", "Channel 3", "Channel 4"]);
    for (const item of cards) expect(item.parentElement).toHaveAttribute("data-masonry-content");
  });

  it("renders 100 channels without a query per card and opens one", async () => {
    // No QueryClientProvider: a card that mounted a query would throw.
    const channels = Array.from({ length: 100 }, (_, index) => testChannel(String(index)));
    render(<ChannelListV2 channels={channels} {...list} />);
    expect(text(screen.getByRole("heading"))).toBe("120,000 subscribers, 100 channels");
    await userEvent.click(screen.getByRole("button", { name: /^Channel 42/ }));
    expect(screen.getByText("stats of Channel 42")).toBeInTheDocument();
  });

  it("remembers the brief list", async () => {
    const first = render(<ChannelListV2 channels={[testChannel("1")]} {...list} />);
    await userEvent.click(screen.getByRole("button", { name: "Brief" }));
    first.unmount();
    render(<ChannelListV2 channels={[testChannel("1")]} {...list} />);
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByRole("button", { name: "Detailed" })).toBeInTheDocument();
  });

  it("keeps the menu of a channel in the brief list", async () => {
    render(<ChannelListV2 channels={[testChannel("1")]} {...list} />);
    await userEvent.click(screen.getByRole("button", { name: "Brief" }));
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Traffic sources" }));
    expect(screen.getByText("sources of Channel 1")).toBeInTheDocument();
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

it("sorts every field both ways and keeps unknown figures at the end", () => {
  const channels = [
    testChannel("none", { currentSubscribersCount: null }, { audience: null, audienceTrend: null }, { paybackPercent: null, adSpend: 0 }),
    testChannel("low", { currentSubscribersCount: 10 }, { audience: null, bookingSchedule: { lastScheduledAt: "2026-01-02T00:00:00.000Z" } }, { paybackPercent: 5 }),
    testChannel("high", { currentSubscribersCount: 90 }, { audience: null, bookingSchedule: { lastScheduledAt: "2026-03-02T00:00:00.000Z" } }, { paybackPercent: 90 }),
  ];
  const ids = (...order: Parameters<typeof sortChannels> extends [unknown, ...infer Rest] ? Rest : never) => sortChannels(channels, ...order).map((c) => c.id);
  expect(ids("subscribers")).toEqual(["high", "low", "none"]);
  expect(ids("subscribers", "asc")).toEqual(["low", "high", "none"]);
  expect(ids("payback", "desc")).toEqual(["high", "low", "none"]);
  expect(ids("payback", "asc")).toEqual(["low", "high", "none"]);
  expect(ids("content").indexOf("low")).toBeLessThan(ids("content").indexOf("high"));
  expect(ids("content", "desc").indexOf("high")).toBeLessThan(ids("content", "desc").indexOf("low"));
  render(<ChannelListV2 {...list} channels={channels} direction="asc" />);
  expect(screen.getAllByRole("article").map((item) => within(item).getAllByRole("button")[0].textContent)).toEqual(["Channel low", "Channel high", "Channel none"]);
});

it("shows a channel as a circle: its photo alone, letters only while there is none", () => {
  const { container, rerender } = render(<ChannelAvatarV2 channel={{ title: "Good News", photoUrl: "https://cdn.test/a.jpg" }} />);
  expect(container.querySelector("[data-entity-avatar]")).toHaveAttribute("data-entity-avatar", "photo");
  rerender(<ChannelAvatarV2 channel={{ title: "Good News", photoUrl: null }} />);
  expect(container.querySelector("[data-entity-avatar]")).toHaveAttribute("data-entity-avatar", "fallback");
  expect(container).toHaveTextContent("GN");
  const css = readFileSync(resolve(__dirname, "channels-v2.module.css"), "utf8");
  expect(css).toMatch(/\.avatar > div \{[^}]*border-radius: 50%;/);
  // In every v2 avatar the placeholder goes away under a photo.
  const shared = readFileSync(resolve(__dirname, "../../../../../app/(internal)/nexeloq-v2/components.css"), "utf8");
  expect(shared).toMatch(/\[data-entity-avatar="photo"\] \{ border: 0; background: none; \}/);
  expect(shared).toMatch(/\[data-entity-avatar="photo"\] > div \{ display: none; \}/);
});

it("ranks payback by its exact value and rounds it only on the screen", () => {
  // Titles are in the opposite order, so a tie after rounding would sort them the wrong way.
  const channels = [testChannel("a", {}, {}, { paybackPercent: 12.6 }), testChannel("b", {}, {}, { paybackPercent: 13.4 })];
  expect(sortChannels(channels, "payback").map((c) => c.id)).toEqual(["b", "a"]);
  render(<ChannelCardV2 channel={channels[0]} onOpen={vi.fn()} {...actions} />);
  expect(text(screen.getByRole("article"))).toContain("Payback13%");
  expect(screen.getByRole("meter", { name: "Payback" })).toHaveAttribute("aria-valuenow", "13");
});

describe("ChannelsHeadV2", () => {
  const head = { tab: "channels" as const, onTab: vi.fn(), sort: "subscribers" as const, onSort: vi.fn() };

  it("opens the sorting from one button, marks the current order and offers nothing else", async () => {
    const view = render(<ChannelsHeadV2 {...head} />);
    expect(screen.queryByRole("button", { name: "Add channel" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    const open = () => userEvent.click(screen.getByRole("button", { name: "Sorting" }));
    await open();
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Subscribers", "Payback", "Decline", "Few posts"]);
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Subscribers");
    await userEvent.click(screen.getByRole("option", { name: "Payback" }));
    expect(head.onSort).toHaveBeenCalledWith("payback");
    expect(screen.queryByRole("dialog")).toBeNull();
    view.rerender(<ChannelsHeadV2 {...head} sort="payback" />);
    await open();
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Payback");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "payback: descending" }));
    expect(head.onSort).toHaveBeenLastCalledWith("subscribers", "desc");
  });

  it("turns the order of the chosen field around and says which one it is", async () => {
    const view = render(<ChannelsHeadV2 {...head} />);
    expect(screen.queryByRole("button", { name: /^subscribers:/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Order: descending. Change to: ascending" }));
    expect(head.onSort).toHaveBeenLastCalledWith("subscribers", "asc");
    view.rerender(<ChannelsHeadV2 {...head} direction="asc" />);
    await userEvent.click(screen.getByRole("button", { name: "Order: ascending. Change to: descending" }));
    expect(head.onSort).toHaveBeenLastCalledWith("subscribers", "desc");
    // Not the usual order, so the page says it and offers the way back.
    await userEvent.click(screen.getByRole("button", { name: "subscribers: ascending" }));
    expect(head.onSort).toHaveBeenLastCalledWith("subscribers", "desc");
    // "Few posts" opens with the shortest stock first.
    view.rerender(<ChannelsHeadV2 {...head} sort="content" />);
    expect(screen.getByRole("button", { name: "Order: ascending. Change to: descending" })).toBeInTheDocument();
  });

  it("puts the one add button into the tabs row, small, for each tab", () => {
    const onAdd = vi.fn();
    const view = render(<ChannelsHeadV2 {...head} onAdd={onAdd} />);
    for (const [tab, name] of [["channels", "Add channel"], ["networks", "Create network"], ["accounts", "Connect account"]] as const) {
      view.rerender(<ChannelsHeadV2 {...head} tab={tab} onAdd={onAdd} />);
      const add = screen.getByRole("button", { name });
      expect(add).toHaveClass("nx-add");
      expect(add.closest("[data-v2-section-tabs]")).not.toBeNull();
    }
  });

  it("sorts only the list of channels", () => {
    render(<ChannelsHeadV2 {...head} tab="networks" sort="payback" />);
    expect(screen.queryByRole("button", { name: "Sorting" })).toBeNull();
    expect(screen.queryByRole("button", { name: "first: payback" })).toBeNull();
  });
});

it("counts people from the audience snapshot first and never turns unknown into zero", () => {
  const snapshot = testChannel("snapshot", { currentSubscribersCount: null }, { audience: { subscribersCount: 12000 } });
  const unknown = testChannel("unknown", { currentSubscribersCount: null }, { audience: null, audienceTrend: null });
  expect(sortChannels([unknown, testChannel("small"), snapshot], "subscribers").map((c) => c.id)).toEqual(["snapshot", "small", "unknown"]);
  render(<ChannelListV2 {...list} channels={[snapshot, unknown]} />);
  expect(text(screen.getByRole("heading"))).toContain("12,000 subscribers");
  expect(text(screen.getByRole("button", { name: "Channel unknown" }).closest("article")!)).toContain("Channel unknownno data");
});
