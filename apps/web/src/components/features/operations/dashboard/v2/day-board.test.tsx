import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DashboardAdPlacement, DashboardPublication, TelegramPublicationSlotOccurrence } from "@telegram-system/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DayBoard } from "./day-board";
import { calendarItems, shortFormat } from "./day-calendar-model";
import type { DayCalendar } from "./use-day-calendar";

const access = vi.hoisted(() => ({ isOwner: true, permissionKeys: [] as string[] }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "ws", access } }) }));
vi.mock("@/providers/i18n-provider", () => ({ useOptionalI18n: () => null, useI18n: () => ({ t: (key: string) => key }) }));

const at = (time: string, day = 22) => `2026-12-${day}T${time}:00.000Z`;
const slot = (time: string, state: TelegramPublicationSlotOccurrence["state"] = "AVAILABLE", day = 22): TelegramPublicationSlotOccurrence =>
  ({ slotId: time, scheduledAt: at(time, day), title: "", kind: "AD", time, timezone: "UTC", state });
const ad = (over: Partial<DashboardAdPlacement> = {}): DashboardAdPlacement => ({
  id: "ad-1", channelId: "city", adSaleId: "sale-1", title: "Anna Kim", scheduledAt: at("10:00"), publishedAt: at("10:04"),
  topMinutes: 60, feedHours: 24, permanent: false, plannedDeleteAt: null, deletedAt: null,
  actualTopMinutes: 30, projectedTopMinutes: null, violation: true, reason: "TOP_SHORT", paid: true, hasPost: true, ...over,
});
const post = (id: string, time: string, kind: "CONTENT" | "VP" = "CONTENT"): DashboardPublication =>
  ({ id, channelId: "city", title: id, kind, status: "SCHEDULED", at: at(time), managedPostId: id });

function show(over: Partial<DayCalendar> = {}, placements = [ad()], publications = [post("morning", "10:34"), post("swap", "15:00", "VP")]) {
  const onOpenSale = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><DayBoard onOpenSale={onOpenSale} calendar={{
    now: new Date(at("11:20")), timezone: "UTC", days: ["2026-12-22", "2026-12-23"], channels: [{ id: "city", title: "City" }], postableChannels: [{ id: "city" }],
    items: calendarItems({ placements, publications }),
    slots: { city: [slot("08:00", "PAST"), slot("10:00", "OCCUPIED"), slot("12:00"), slot("18:30"), slot("09:00", "AVAILABLE", 23)] },
    ...over,
  } as unknown as DayCalendar} /></QueryClientProvider>);
  return onOpenSale;
}
const columns = () => screen.queryAllByText(/^\d\d:\d\d$/, { selector: "span" }).map((node) => node.textContent);

beforeEach(() => {
  Object.assign(access, { isOwner: true, permissionKeys: [] });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(at("11:20")) });
});
afterEach(() => vi.useRealTimers());

describe("day board", () => {
  it("starts with ad slots only and shows every publication of the day on a tap", () => {
    show();
    // 08:00 has passed unsold: nothing to show there, so there is no column either.
    expect(columns()).toEqual(["10:00", "12:00", "18:30"]);
    expect(screen.getByRole("heading", { name: "Free: 2 slots" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /morning/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All slots" }));
    expect(columns()).toEqual(["10:00", "12:00", "15:00", "18:00"]);
    expect(screen.getByRole("link", { name: "City, 10:34, post morning" })).toHaveAttribute("href", "/telegram-posts/city/editor?postId=morning");
    expect(screen.getByRole("heading", { name: "Free: 2 slots" })).toBeInTheDocument();
  });

  it("shows deals outside the schedule in their channel's row without new columns or a hidden free slot", () => {
    show({}, [
      ad(),
      ad({ id: "off", title: "Oleg Berg", adSaleId: "sale-2", scheduledAt: at("13:17"), publishedAt: null, violation: null, paid: false, hasPost: false }),
      ad({ id: "early", title: "Ira Lum", scheduledAt: at("06:40"), publishedAt: null, violation: null }),
    ], [post("swap", "15:05", "VP")]);
    expect(columns()).toEqual(["08:00", "10:00", "12:00", "18:30"]);
    expect(screen.getByRole("heading", { name: "Free: 2 slots" })).toBeInTheDocument();
    const deal = screen.getByRole("button", { name: /^City, 13:17, outside the schedule, Ad Oleg Berg.*unpaid$/ });
    expect(deal).toHaveTextContent("13:17");
    expect(deal).toHaveAttribute("data-tone", "waiting");
    expect(deal).toHaveAttribute("data-off", "true");
    // Under the last slot before it, next to the place that is still free there.
    const cell = deal.closest("div")!;
    expect(within(cell).getByRole("button", { name: "City, 12:00: free" })).toBeEnabled();
    expect(within(cell).getByRole("link", { name: "City, 15:05, outside the schedule, VP swap" })).toHaveAttribute("data-tone", "vp");
    expect(screen.getByRole("button", { name: /06:40, outside the schedule/ }).closest("div")).toHaveStyle({ gridColumn: "2" });
    expect(screen.getByRole("button", { name: /10:04, Ad Anna Kim/ })).not.toHaveAttribute("data-off", "true");
    expect(screen.getByText("outside the schedule", { selector: "p span" })).toBeInTheDocument();
  });

  // Times are stored in UTC and the schedule is in Kyiv: ads at 10:10, 14:10 and 18:10, content in between.
  it.each([
    ["ten minutes before a content slot", "10:00", "12:00", "10:10"],
    ["with no slot near", "13:00", "15:00", "14:10"],
    ["exactly on a content slot", "11:10", "13:10", "10:10"],
  ])("shows a deal %s with its own time, never as a deal of an ad slot", (_, utc, kyiv, under) => {
    const adSlots = [slot("08:10"), slot("12:10"), slot("16:10")];
    show({ timezone: "Europe/Kyiv", now: new Date(at("06:00")), slots: { city: adSlots } },
      [ad({ scheduledAt: at(utc), publishedAt: null, violation: null })], [post("content", "10:10"), post("lunch", "11:10")]);
    expect(columns()).toEqual(["10:10", "14:10", "18:10"]);
    expect(screen.getByRole("heading", { name: "Free: 3 slots" })).toBeInTheDocument();
    const deal = screen.getByRole("button", { name: new RegExp(`^City, ${kyiv}, outside the schedule, Ad Anna Kim`) });
    expect(within(deal).getByText(kyiv)).toBeVisible();
    expect(deal).toHaveAttribute("data-off", "true");
    expect(within(deal.closest("div")!).getByRole("button", { name: `City, ${under}: free` })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "All slots" }));
    expect(screen.getByRole("button", { name: new RegExp(`^City, ${kyiv}, Ad Anna Kim`) })).toHaveTextContent(kyiv);
  });

  it("keeps a VP in the slot it was planned for when it came out a little later", () => {
    show({ slots: { city: [slot("10:00", "PAST"), slot("18:30")] } }, [], [{ ...post("swap", "10:03", "VP"), scheduledAt: at("10:00") }]);
    expect(screen.getByRole("link", { name: "City, 10:03, VP swap" })).not.toHaveAttribute("data-off", "true");
  });

  // 21:59 UTC on the 21st is 23:59 in Kyiv; 22:03 UTC is already the 22nd there.
  it.each([
    ["VP", [], [{ ...post("late", "00:00", "VP"), at: at("22:03", 21), scheduledAt: at("21:59", 21) }], /^City, 00:03, .*VP late/],
    ["ad", [ad({ scheduledAt: at("21:59", 21), publishedAt: at("22:03", 21) })], [], /^City, 00:03, .*Ad Anna Kim/],
  ])("shows a %s planned before midnight on the day it really came out, once", (_, placements, publications, name) => {
    const slots = { city: [slot("21:59", "OCCUPIED", 21), slot("08:10")] };
    const board = (today: string) => {
      cleanup();
      show({ timezone: "Europe/Kyiv", now: new Date(at("06:00")), days: [today, "2026-12-23"], slots }, placements, publications);
      return screen.queryAllByLabelText(name).length;
    };
    expect(board("2026-12-21")).toBe(0);
    expect(board("2026-12-22")).toBe(1);
    expect(columns()).toEqual(["10:10"]);
    fireEvent.click(screen.getByRole("button", { name: "Wed 23" }));
    expect(screen.queryByLabelText(name)).toBeNull();
  });

  it("shows a deal of a channel without a schedule", () => {
    show({ slots: {} }, [ad()], [post("swap", "15:00", "VP")]);
    expect(columns()).toEqual([]);
    expect(screen.getByRole("button", { name: /10:04, outside the schedule, Ad Anna Kim/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /15:00, outside the schedule, VP swap/ })).toBeVisible();
  });

  it("does not offer a hidden deal or a post this app does not manage", () => {
    show({}, [ad({ title: "", paid: null })], [{ ...post("swap", "15:00", "VP"), managedPostId: null }]);
    expect(screen.getByRole("img", { name: /^City, 10:04, Ad, 1\/24/ })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /VP swap/ })).toBeInTheDocument();
  });

  it("marks a broken format, keeps the ad in the slot it was sold for and opens its deal", () => {
    const onOpenSale = show();
    const cell = screen.getByRole("button", { name: "City, 10:04, Ad Anna Kim, 1/24, on top 30 min instead of 1 h, paid" });
    expect(cell).toHaveAttribute("data-bad", "true");
    expect(cell).toHaveTextContent("Anna Kim1/24→30m");
    fireEvent.click(cell);
    expect(onOpenSale).toHaveBeenCalledWith("sale-1");
  });

  it("never shows an unknown time on top as fine", () => {
    for (const over of [{ reason: "UNSYNCED" }, { reason: "NO_NEXT_POST", actualTopMinutes: null }] as const)
      expect(shortFormat(ad({ violation: null, ...over }), false)).toEqual(["1/24", "→?"]);
    show({}, [ad({ violation: null, reason: "UNSYNCED", paid: false, hasPost: false })]);
    const cell = screen.getByRole("button", { name: /time on top unknown: no fresh data.*unpaid$/ });
    expect(cell).not.toHaveAttribute("data-bad", "true");
    fireEvent.mouseEnter(cell.parentElement!);
    expect(screen.getByText("time on top unknown: no fresh data, on top 30 min")).toBeVisible();
  });

  describe("one deal or VP over several channels", () => {
    const channels = ["city", "news", "cards"].map((id) => ({ id, title: id.toUpperCase() }));
    const deal = (channelId: string, over: Partial<DashboardAdPlacement> = {}) => ad({
      id: `ad-${channelId}`, channelId, scheduledAt: at("12:00"), publishedAt: null, actualTopMinutes: null, projectedTopMinutes: 70, violation: false, reason: null,
      price: "550.00", currency: "UAH", expectedViews: 1700, partner: { name: "Anna Kim", username: "annaads", photoUrl: null }, ...over,
    });
    const swap = (channelId: string): DashboardPublication => ({ ...post(`swap-${channelId}`, "15:00", "VP"), channelId, expectedViews: 800,
      promotion: { id: "plan:one", arrivals: 13, partner: { name: "Koby", username: "koby190", photoUrl: null } } });
    const slots = Object.fromEntries(channels.map(({ id }) => [id, [slot("12:00", "OCCUPIED"), slot("18:30")]]));

    it("is one long block with the client, the whole sum and all the views", () => {
      const onOpenSale = show({ channels: channels as never, slots }, channels.map(({ id }) => deal(id)), [swap("news"), swap("cards")]);
      const block = screen.getByRole("button", { name: "CITY, NEWS, CARDS, 12:00, Ad Anna Kim, 1/24, will stay on top 1 h 10 min, paid, ₴1,650, ≈ 5.1k views" });
      expect(block.closest("div")).toHaveStyle({ gridRow: "2 / span 3" });
      expect(block).toHaveTextContent("Anna Kim₴1,650≈ 5.1k1/24");
      fireEvent.click(block);
      expect(onOpenSale).toHaveBeenCalledWith("sale-1");
      const vp = screen.getByRole("link", { name: /^NEWS, CARDS, 15:00, outside the schedule, VP Koby, ≈ 1.6k views$/ });
      expect(vp.closest("div")).toHaveStyle({ gridRow: "3 / span 2" });
      expect(vp).toHaveTextContent("+13");
    });

    it("has its own column among all publications, so posts of the same hour do not tear it", () => {
      show({ channels: channels as never, slots }, channels.map(({ id }) => deal(id)), [{ ...post("lunch", "12:10"), channelId: "news" }]);
      fireEvent.click(screen.getByRole("button", { name: "All slots" }));
      expect(columns()).toEqual(["12:00", "12:00", "18:00"]);
      expect(screen.getByRole("button", { name: /^CITY, NEWS, CARDS, 12:00/ }).closest("div")).toHaveStyle({ gridRow: "2 / span 3" });
      expect(screen.queryByText("taken")).toBeNull();
      cleanup();
      // Another client's ad of the same minute joins that column instead of the slot before it.
      show({ channels: channels as never, slots: { city: [slot("10:00")] } },
        [deal("city"), deal("news"), deal("cards", { id: "other", adSaleId: "sale-2", partner: { name: "Oleg", username: null, photoUrl: null } })], []);
      expect(columns()).toEqual(["12:00"]);
      const block = screen.getByRole("button", { name: /^CITY, NEWS, 12:00/ }).closest("div")!;
      expect(screen.getByRole("button", { name: /Ad Oleg/ }).closest("div")!.style.gridColumn).toBe(block.style.gridColumn);
    });

    it("stays one block among all publications when its channels came out minutes apart", () => {
      const out = (channelId: string, time: string) => deal(channelId, { scheduledAt: at("10:10"), publishedAt: at(time) });
      show({ channels: channels as never, slots: {} }, [out("city", "10:10"), out("news", "10:11"), out("cards", "11:02")], []);
      fireEvent.click(screen.getByRole("button", { name: "All slots" }));
      expect(columns()).toEqual(["10:10"]);
      expect(screen.getByRole("button", { name: /^CITY, NEWS, CARDS, 10:10/ }).closest("div")).toHaveStyle({ gridRow: "2 / span 3" });
    });

    it("stays apart where another channel stands in between, and turns red with its worst channel", () => {
      show({ channels: channels as never, slots }, [deal("city"), deal("cards")], []);
      expect(screen.getAllByRole("button", { name: /Ad Anna Kim/ })).toHaveLength(2);
      cleanup();
      const late = deal("news", { projectedTopMinutes: 10, violation: true, reason: "TOP_SHORT" });
      show({ channels: channels as never, slots }, [deal("city"), late, deal("cards")], [{ ...post("Lunch", "12:10"), channelId: "news" }]);
      const block = screen.getByRole("button", { name: /will stay on top 10 min instead of 1 h/ });
      expect(block).toHaveAttribute("data-bad", "true");
      fireEvent.mouseEnter(block.parentElement!);
      expect(screen.getByText("NEWS: will stay on top 10 min instead of 1 h")).toBeVisible();
      expect(screen.getByText("12:10 Lunch")).toBeVisible();
      expect(block).not.toHaveAttribute("title");
    });
  });

  it("offers a sale, a promotion or a post for a free slot, with the channel and time filled in", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "City, 18:30: free" }));
    const sheet = screen.getByRole("dialog", { name: "today, 18:30" });
    expect(within(sheet).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      expect.stringMatching(/^\/ad-sales\/sales\?create-new=sale&create-channel=city&create-at=2026-12-22T18%3A30/),
      expect.stringMatching(/create-new=mutual-promotion&create-channel=city/),
      expect.stringMatching(/create-new=own-channels&create-channel=city/),
      expect.stringMatching(/^\/telegram-posts\/city\/editor\?create-channel=city/),
    ]);
  });

  it("checks the clock when a free slot is pressed, not when the day was opened", () => {
    show();
    const noon = screen.getByRole("button", { name: "City, 12:00: free" });
    vi.setSystemTime(new Date(at("12:01")));
    fireEvent.click(noon);
    expect(screen.queryByRole("dialog", { name: "today, 12:00" })).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("12:00 has already passed");
    expect(screen.queryByRole("button", { name: "City, 12:00: free" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "City, 18:30: free" }));
    expect(screen.getByRole("dialog", { name: "today, 18:30" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns about another ad's top and does not offer the place without the right to create", () => {
    access.isOwner = false;
    show({}, [ad({ topMinutes: 180, publishedAt: null })]);
    expect(screen.getByRole("button", { name: "City, 12:00: another ad is on top" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "City, 18:30: free" })).toBeDisabled();
  });

  it("offers only what the channel itself allows", () => {
    show({ postableChannels: [] });
    fireEvent.click(screen.getByRole("button", { name: "City, 18:30: free" }));
    const links = within(screen.getByRole("dialog", { name: "today, 18:30" })).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([expect.stringContaining("create-new=mutual-promotion"), expect.stringContaining("create-new=own-channels")]);
  });

  it("does not offer a place in a channel where nothing can be created", () => {
    Object.assign(access, { isOwner: false, permissionKeys: ["posts.create"] });
    show({ postableChannels: [] });
    expect(screen.getByRole("button", { name: "City, 18:30: free" })).toBeDisabled();
    cleanup();
    show();
    expect(screen.getByRole("button", { name: "City, 18:30: free" })).toBeEnabled();
  });

  it("warns about a top promised yesterday until it ends", () => {
    show({
      now: new Date(at("00:05")), slots: { city: [slot("00:15"), slot("00:45")] },
      carriedTops: [{ channelId: "other", until: at("23:00") }, { channelId: "city", until: at("00:45") }],
    }, [], []);
    expect(screen.getByRole("button", { name: "City, 00:15: another ad is on top" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "City, 00:45: free" })).toBeInTheDocument();
  });

  it("says a slot is taken when nothing here explains what took it", () => {
    show({ slots: { city: [slot("20:00", "OCCUPIED")] } }, [], []);
    expect(screen.getByText("taken")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "No free slots" })).toBeInTheDocument();
  });

  it("shows every channel at once in the given order, however many there are, and changes the day", () => {
    const many = (length: number) => ({ channels: Array.from({ length }, (_, index) => ({ id: index ? `c${index}` : "city", title: `Channel ${index}` })) as never });
    show(many(40));
    expect(screen.getAllByRole("link", { name: /^Channel \d+$/ }).map((link) => link.textContent && link.getAttribute("aria-label")))
      .toEqual(Array.from({ length: 40 }, (_, index) => `Channel ${index}`));
    expect(screen.queryByRole("button", { name: /channels|fewer/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Wed 23" }));
    expect(columns()).toEqual(["09:00"]);
  });
});

const reads = vi.hoisted(() => ({ dashboardCalendar: vi.fn(), occurrences: vi.fn() }));
vi.mock("@/lib/api", () => ({ telegramPublicationSchedulesApi: reads }));

it("opens the selected week, marks a history post covering an ad and creates from the exact free slot", async () => {
  reads.dashboardCalendar.mockResolvedValue({
    placements: [ad()], publications: [{ ...post("unexpected", "10:34"), managedPostId: null, status: "PUBLISHED" }],
    adSlotsByChannel: { city: [slot("18:30")] }, carriedTops: [],
  });
  reads.occurrences.mockResolvedValue([{ ...slot("13:10"), kind: "CONTENT" }]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  expect(await week.findByText("13:10")).toBeVisible();
  expect(week.getByLabelText(/unexpected.*covers ad/)).toHaveAttribute("data-bad", "true");
  expect(reads.dashboardCalendar).toHaveBeenCalledWith(["city"], { from: at("00:00", 21), to: at("00:00", 28) });
  fireEvent.click(week.getByRole("button", { name: /18:30.*free/ }));
  const menu = within(screen.getByRole("dialog", { name: "today, 18:30" }));
  expect(menu.getAllByRole("link")[0]).toHaveAttribute("href", expect.stringContaining("create-channel=city&create-at=2026-12-22T18%3A30"));
});

it("changes channel and week and sends a custom workspace time to the same menu", async () => {
  reads.dashboardCalendar.mockResolvedValue({ publications: [], placements: [], adSlotsByChannel: {} });
  reads.occurrences.mockResolvedValue([]);
  show({ timezone: "Europe/Warsaw", channels: [{ id: "city", title: "City" }, { id: "sea", title: "Sea" }] as never });
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  fireEvent.click(screen.getByRole("button", { name: "Channel" }));
  fireEvent.click(await screen.findByRole("option", { name: /Sea/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next week" }));
  await screen.findByText("No slots or publications");
  expect(reads.dashboardCalendar).toHaveBeenLastCalledWith(["sea"], {
    from: at("23:00", 27), to: "2027-01-03T23:00:00.000Z",
  });
  fireEvent.click(screen.getByRole("button", { name: "Custom time (outside a slot)" }));
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "16:17" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  const menu = within(screen.getByRole("dialog", { name: /16:17/ }));
  expect(menu.getAllByRole("link")[0]).toHaveAttribute("href", expect.stringContaining("create-channel=sea&create-at=2026-12-28T15%3A17"));
});

it("marks coverage carried from Sunday only until the promised top ends and respects creation rights", async () => {
  access.isOwner = false;
  reads.dashboardCalendar.mockResolvedValue({
    placements: [], publications: [post("early", "00:12"), post("boundary", "00:30")].map((item) => ({
      ...item, status: "PUBLISHED", at: item.at.replace("12-22", "12-21"),
    })),
    adSlotsByChannel: { city: [slot("19:00")] }, carriedTops: [{ channelId: "city", until: at("00:30", 21) }],
  });
  reads.occurrences.mockResolvedValue([]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  expect(await week.findByLabelText(/early.*covers ad/)).toHaveAttribute("data-bad", "true");
  expect(week.getByLabelText(/boundary/)).toHaveAttribute("data-bad", "false");
  expect(week.getByRole("button", { name: /19:00.*free/ })).toBeDisabled();
  expect(week.queryByText(/Custom time/)).toBeNull();
});

it.each([
  ["within the server's 30-second tolerance", { publishedAt: "2026-12-22T10:00:30.000Z" }, "11:00"],
  ["after the ad was deleted", { deletedAt: at("10:15") }, "10:16"],
  ["after an overdue placement never published", { publishedAt: null, reason: "UNPUBLISHED" }, "10:16"],
] as const)("does not flag a post %s", async (_, change, time) => {
  reads.dashboardCalendar.mockResolvedValue({
    placements: [ad(change)], publications: [{ ...post("news", time), status: "PUBLISHED" }], adSlotsByChannel: {},
  });
  reads.occurrences.mockResolvedValue([]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  expect(await week.findByLabelText(/post news/)).toHaveAttribute("data-bad", "false");
});

it("keeps delayed deliveries in their reservations and labels them with actual times", async () => {
  reads.dashboardCalendar.mockResolvedValue({
    placements: [ad()], publications: [post("late", "12:01")], adSlotsByChannel: { city: [slot("10:00", "OCCUPIED")] },
  });
  reads.occurrences.mockResolvedValue([{ ...slot("12:00", "OCCUPIED"), kind: "CONTENT", postId: "late" }]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  await week.findByText("12:00");
  expect(week.getAllByRole("rowheader").map((node) => node.textContent)).toEqual(["10:00", "12:00"]);
  expect(within(week.getByRole("row", { name: /10:00/ })).getByLabelText(/10:04, Ad/)).toBeVisible();
  expect(within(week.getByRole("row", { name: /12:00/ })).getByLabelText(/12:01, post late/)).toBeVisible();
});

it("distinguishes simultaneous ad and post times by channel, local date, time and kind", async () => {
  reads.dashboardCalendar.mockResolvedValue({ placements: [], publications: [], adSlotsByChannel: { city: [slot("18:30")] } });
  reads.occurrences.mockResolvedValue([{ ...slot("18:30"), kind: "CONTENT", slotId: "regular" }]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  expect(await week.findByRole("button", { name: "City, Dec 22, 18:30: free" })).toBeVisible();
  expect(week.getByRole("button", { name: "City, Dec 22, 18:30: post time" })).toBeVisible();
});

it("keeps a late ad visible when its reservation was outside the displayed week", async () => {
  reads.dashboardCalendar.mockResolvedValue({
    placements: [ad({ scheduledAt: at("23:59", 20), publishedAt: at("00:01", 21) })],
    publications: [], adSlotsByChannel: {},
  });
  reads.occurrences.mockResolvedValue([]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  expect(await week.findByRole("rowheader", { name: "00:01" })).toBeVisible();
});

it("only counts published or upcoming items as covering a top", async () => {
  reads.dashboardCalendar.mockResolvedValue({
    placements: [
      ad({ id: "promise", publishedAt: at("10:00"), topMinutes: 180 }),
      ad({ id: "missed", title: "Missed", scheduledAt: at("10:15"), publishedAt: null, reason: "UNPUBLISHED", violation: null }),
    ],
    publications: [post("overdue", "10:30"), { ...post("pending", "11:20"), status: "PUBLISHING" },
      { ...post("live", "11:10"), status: "PUBLISHED" }, post("upcoming", "12:00")],
    adSlotsByChannel: {},
  });
  reads.occurrences.mockResolvedValue([]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  expect(await week.findByLabelText(/post overdue/)).toHaveAttribute("data-bad", "false");
  expect(week.getByLabelText(/post pending/)).toHaveAttribute("data-bad", "false");
  expect(week.getByLabelText(/Ad Missed/)).toHaveAttribute("data-bad", "false");
  expect(week.getByLabelText(/post live, covers ad/)).toBeVisible();
  expect(week.getByLabelText(/post upcoming, covers ad/)).toBeVisible();
});

it("checks the clock when a slot or a custom time is pressed, not when the week was opened", async () => {
  reads.dashboardCalendar.mockResolvedValue({ placements: [], publications: [], adSlotsByChannel: { city: [slot("12:00"), slot("18:30")] } });
  reads.occurrences.mockResolvedValue([]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  const noon = await week.findByRole("button", { name: /12:00.*free/ });
  fireEvent.click(week.getByRole("button", { name: /Custom time/ }));
  fireEvent.change(week.getByLabelText("Time"), { target: { value: "12:15" } });
  vi.setSystemTime(new Date(at("12:01")));
  fireEvent.click(noon);
  expect(screen.queryByRole("dialog", { name: "today, 12:00" })).toBeNull();
  expect(week.getByRole("alert")).toHaveTextContent("12:00 has already passed");
  expect(week.queryByRole("button", { name: /12:00.*free/ })).toBeNull();
  vi.setSystemTime(new Date(at("12:16")));
  fireEvent.click(week.getByRole("button", { name: "Continue" }));
  expect(screen.queryByRole("dialog", { name: "today, 12:15" })).toBeNull();
  expect(week.getByRole("button", { name: "Continue" })).toBeDisabled();
  fireEvent.click(week.getByRole("button", { name: /18:30.*free/ }));
  expect(screen.getByRole("dialog", { name: "today, 18:30" })).toBeVisible();
});

it("warns that a custom time is taken by a slot or a publication and still lets the owner continue", async () => {
  reads.dashboardCalendar.mockResolvedValue({
    placements: [], publications: [post("evening", "20:00")], adSlotsByChannel: { city: [slot("12:00", "OCCUPIED"), slot("18:30")] },
  });
  reads.occurrences.mockResolvedValue([]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  await week.findByText("20:00");
  fireEvent.click(week.getByRole("button", { name: /Custom time/ }));
  const pick = (value: string) => fireEvent.change(week.getByLabelText("Time"), { target: { value } });
  for (const free of ["18:30", "19:00"]) {
    pick(free);
    expect(week.queryByRole("status")).toBeNull();
  }
  for (const taken of ["20:00", "12:00"]) {
    pick(taken);
    expect(week.getByRole("status")).toHaveTextContent("already taken");
  }
  fireEvent.click(week.getByRole("button", { name: "Continue" }));
  expect(screen.getByRole("dialog", { name: "today, 12:00" })).toBeVisible();
});
