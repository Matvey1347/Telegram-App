import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DashboardAdPlacement, DashboardPublication, TelegramPublicationSlotOccurrence } from "@telegram-system/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateWindowHost } from "@/components/layout/v2/create-window-host";
import { DayBoard } from "./day-board";
import { WeekSlots } from "./week-slots";
import { buildBoard } from "./day-board-model";
import { calendarItems, shortFormat } from "./day-calendar-model";
import styles from "./day-board.module.css";
import type { DayCalendar } from "./use-day-calendar";

vi.mock("@/components/layout/v2/create-windows", () => ({
  CreateWindows: ({ kind, slot }: { kind: string; slot: { channelId: string; at: string } | null }) =>
    <div role="dialog" aria-label={`window ${kind}`}>{slot?.channelId} {slot?.at}</div>,
}));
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

function show(over: Partial<DayCalendar> = {}, placements = [ad()], publications = [post("morning", "10:34"), post("swap", "15:00", "VP")], opened: "ads" | "as is" = "ads", shell = false) {
  const onOpenSale = vi.fn();
  const now = over.now ?? new Date(at("11:20"));
  vi.setSystemTime(now);
  render(<QueryClientProvider client={new QueryClient()}><DayBoard onOpenSale={onOpenSale} showPastDays onNavigate={() => undefined} calendar={{
    now, refreshNow: vi.fn(), timezone: "UTC", days: ["2026-12-22", "2026-12-23"], channels: [{ id: "city", title: "City" }], postableChannels: [{ id: "city" }],
    items: calendarItems({ placements, publications }),
    slots: { city: [slot("08:00", "PAST"), slot("10:00", "OCCUPIED"), slot("12:00"), slot("18:30"), slot("09:00", "AVAILABLE", 23)] },
    ...over,
  } as unknown as DayCalendar} /></QueryClientProvider>, shell ? { wrapper: ({ children }) => <CreateWindowHost pathname="/">{children}</CreateWindowHost> } : undefined);
  // The board opens with every publication; most cases below are about the ads alone.
  if (opened === "ads") fireEvent.click(screen.getByRole("button", { name: "Ads" }));
  return onOpenSale;
}
const columns = () => screen.queryAllByText(/^\d\d:\d\d$/, { selector: "span" }).map((node) => node.textContent);

beforeEach(() => {
  // The board asks the real clock on every press. Only the date is set, so waiting still works.
  vi.useFakeTimers({ toFake: ["Date"] });
  Object.assign(access, { isOwner: true, permissionKeys: [] });
});
afterEach(() => { vi.useRealTimers(); });

describe("day board", () => {
  it("opens on today with earlier days beside it", () => {
    const offsetLeft = vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-pressed") === "true" ? 400 : 0;
    });
    const offsetWidth = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(70);
    try {
      show({}, [], [], "as is");
      expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Mon 21" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Today" }).parentElement?.scrollLeft).toBe(248);
    } finally { offsetLeft.mockRestore(); offsetWidth.mockRestore(); }
  });

  it("keeps today visible after the ten-day strip loads", () => {
    const offsetLeft = vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-pressed") === "true" ? 400 : 0;
    });
    const offsetWidth = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(70);
    try {
      const calendar = { now: new Date(at("11:20")), refreshNow: vi.fn(), timezone: "UTC", days: ["2026-12-22"],
        channels: [], postableChannels: [], items: [] } as unknown as DayCalendar;
      const board = (loading: boolean) => <QueryClientProvider client={new QueryClient()}>
        <DayBoard calendar={{ ...calendar, loading }} showPastDays onNavigate={() => undefined} />
      </QueryClientProvider>;
      const { rerender } = render(board(true));
      rerender(board(false));
      const today = screen.getByRole("button", { name: "Today" });
      expect(today).toHaveAttribute("aria-pressed", "true");
      expect(today.parentElement?.scrollLeft).toBe(248);
    } finally { offsetLeft.mockRestore(); offsetWidth.mockRestore(); }
  });

  it("keeps the owner's strip position when the clock updates within the day", () => {
    const offsetLeft = vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-pressed") === "true" ? 400 : 0;
    });
    const offsetWidth = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(70);
    try {
      const client = new QueryClient();
      const days = ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"];
      const board = (now: Date) => <QueryClientProvider client={client}>
        <DayBoard calendar={{ now, refreshNow: vi.fn(), timezone: "UTC", days, channels: [], postableChannels: [], items: [] } as unknown as DayCalendar}
          showPastDays onNavigate={() => undefined} />
      </QueryClientProvider>;
      const { rerender } = render(board(new Date(at("11:20"))));
      const strip = screen.getByRole("button", { name: "Today" }).parentElement!;
      strip.scrollLeft = 600;
      rerender(board(new Date(at("11:21"))));
      expect(strip.scrollLeft).toBe(600);
    } finally { offsetLeft.mockRestore(); offsetWidth.mockRestore(); }
  });

  it("opens the first day when the loaded calendar moves to the next range", () => {
    const calendar = { now: new Date(at("11:20")), refreshNow: vi.fn(), timezone: "UTC",
      days: ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"],
      channels: [], postableChannels: [], items: [] } as unknown as DayCalendar;
    render(<QueryClientProvider client={new QueryClient()}>
      <DayBoard calendar={calendar} showPastDays onNavigate={() => undefined} />
    </QueryClientProvider>);
    expect(screen.getByRole("button", { name: "Sun 27" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Today" })).not.toHaveAttribute("aria-pressed", "true");
  });

  it("can request a past date and return to today", () => {
    const navigate = vi.fn();
    vi.setSystemTime(new Date(at("11:20")));
    render(<QueryClientProvider client={new QueryClient()}><DayBoard onNavigate={navigate} calendar={{
      now: new Date(at("11:20")), refreshNow: vi.fn(), timezone: "UTC", days: ["2026-12-22"],
      channels: [], postableChannels: [], items: [],
    } as unknown as DayCalendar} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Choose day" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^1$/ })[0]);
    expect(navigate).toHaveBeenCalledWith("2026-12-01");
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(navigate).toHaveBeenCalledWith("2026-12-21");
    fireEvent.click(screen.getByRole("button", { name: "Go to today" }));
    expect(navigate).toHaveBeenCalledWith("2026-12-22");
  });

  it("moves the default selection to the new today after midnight", () => {
    const client = new QueryClient();
    const calendar = { refreshNow: vi.fn(), timezone: "UTC", days: ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"],
      channels: [], postableChannels: [], items: [] } as unknown as DayCalendar;
    const board = (now: Date, days: string[]) => <QueryClientProvider client={client}>
      <DayBoard calendar={{ ...calendar, now, days }} />
    </QueryClientProvider>;
    const { rerender } = render(board(new Date(at("23:59", 22)), calendar.days));
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    rerender(board(new Date(at("00:01", 23)), ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]));
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
  });

  it("clears a picked future day when today changes at midnight", () => {
    const client = new QueryClient();
    const base = { refreshNow: vi.fn(), timezone: "UTC", channels: [], postableChannels: [], items: [] };
    const board = (now: Date, days: string[]) => <QueryClientProvider client={client}>
      <DayBoard calendar={{ ...base, now, days } as unknown as DayCalendar} showPastDays onNavigate={() => undefined} />
    </QueryClientProvider>;
    const { rerender } = render(board(new Date(at("23:59", 22)), ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]));
    fireEvent.click(screen.getByRole("button", { name: "Fri 25" }));
    expect(screen.getByRole("button", { name: "Fri 25" })).toHaveAttribute("aria-pressed", "true");
    rerender(board(new Date(at("00:01", 23)), ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]));
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps navigation available when a date fails to load", () => {
    const navigate = vi.fn();
    vi.setSystemTime(new Date(at("11:20")));
    render(<QueryClientProvider client={new QueryClient()}><DayBoard onNavigate={navigate} calendar={{
      now: new Date(at("11:20")), refreshNow: vi.fn(), timezone: "UTC", days: ["2026-12-01"],
      channels: [], postableChannels: [], items: [], failed: true, retry: vi.fn(),
    } as unknown as DayCalendar} /></QueryClientProvider>);
    expect(screen.getByText("Could not load the day calendar")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "No free slots" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Go to today" }));
    expect(navigate).toHaveBeenCalledWith("2026-12-22");
  });

  it("does not report availability or offer the week view while loading", () => {
    show({ loading: true }, [], [], "as is");
    expect(screen.queryByRole("heading", { name: "No free slots" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Full week" })).toBeDisabled();
  });

  it("keeps cached entries visible but does not offer unverified free slots", () => {
    show({ checking: true } as Partial<DayCalendar>, [ad()], [], "as is");
    expect(screen.getByText(/Anna Kim/)).toBeVisible();
    expect(screen.getByText("Checking availability…")).toBeVisible();
    expect(screen.queryByRole("button", { name: /City, 12:00: free/ })).not.toBeInTheDocument();
  });

  it("keeps cached entries and offers retry after a background failure", () => {
    const retry = vi.fn();
    show({ needsRetry: true, retry } as Partial<DayCalendar>, [ad()], [], "as is");
    expect(screen.getByText(/Anna Kim/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /City, 12:00: free/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry availability check" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("returns to the current day even if the page stayed open past midnight", () => {
    const navigate = vi.fn(), refreshNow = vi.fn();
    vi.setSystemTime(new Date(at("00:01", 23)));
    render(<QueryClientProvider client={new QueryClient()}><DayBoard onNavigate={navigate} calendar={{
      now: new Date(at("23:59", 22)), refreshNow, timezone: "UTC", days: ["2026-12-01"],
      channels: [], postableChannels: [], items: [],
    } as unknown as DayCalendar} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Go to today" }));
    expect(navigate).toHaveBeenCalledWith("2026-12-23");
    expect(refreshNow).toHaveBeenCalled();
  });

  it("keeps the filter and navigation focus while loading another day", () => {
    const calendar = { now: new Date(at("11:20")), refreshNow: vi.fn(), timezone: "UTC", days: ["2026-12-22"],
      channels: [], postableChannels: [], items: [] } as unknown as DayCalendar;
    const navigate = vi.fn();
    const client = new QueryClient();
    const board = (loading: boolean) => <QueryClientProvider client={client}>
      <DayBoard calendar={{ ...calendar, loading }} onNavigate={navigate} />
    </QueryClientProvider>;
    const { rerender } = render(board(false));
    fireEvent.click(screen.getByRole("button", { name: "Ads" }));
    const previous = screen.getByRole("button", { name: "Previous day" });
    previous.focus();
    fireEvent.click(previous);
    rerender(board(true));
    expect(previous).toHaveFocus();
    rerender(board(false));
    expect(screen.getByRole("button", { name: "All slots" })).toBeVisible();
  });

  it("scrolls to the current time after the calendar finishes loading", () => {
    const offset = vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockReturnValue(500);
    try {
      const calendar = { now: new Date(at("11:20")), refreshNow: vi.fn(), timezone: "UTC", days: ["2026-12-22"],
        channels: [{ id: "city", title: "City" }], postableChannels: [], items: [], slots: { city: [slot("12:00")] } } as unknown as DayCalendar;
      const client = new QueryClient();
      const board = (loading: boolean) => <QueryClientProvider client={client}><DayBoard calendar={{ ...calendar, loading }} /></QueryClientProvider>;
      const { rerender, container } = render(board(true));
      rerender(board(false));
      expect(container.querySelector("[data-mode]")!.scrollLeft).toBe(450);
      expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Today" }).parentElement?.scrollLeft).toBe(488);
    } finally { offset.mockRestore(); }
  });

  it("shows historical entries without opening editors or offering past slots", () => {
    show({ now: new Date(at("11:20", 23)), days: ["2026-12-22"],
      slots: { city: [slot("12:00")] } }, [ad()], [post("morning", "10:34")], "as is");
    expect(screen.getByRole("img", { name: /^City, 10:04, Ad Anna Kim/ })).toBeVisible();
    expect(screen.getByRole("img", { name: "City, 10:34, post morning" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /City, 12:00: free/ })).not.toBeInTheDocument();
  });

  it("names a navigated future day accurately when creating", () => {
    show({ days: ["2026-12-23"], slots: { city: [slot("09:00", "AVAILABLE", 23)] } }, [], [], "as is");
    fireEvent.click(screen.getByRole("button", { name: "City, 09:00: free" }));
    expect(screen.getByRole("dialog", { name: "tomorrow, 09:00" })).toBeVisible();
  });
  it("shows posts in the same channel and minute as one conflict and opens either post", () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
    show({}, [], [post("First", "12:00"), post("Second", "12:00"), post("Later", "12:10")], "as is");
    const conflict = screen.getByRole("button", { name: "City, 12:00: 2 posts in one slot" });
    expect(conflict).toHaveAttribute("data-bad", "true");
    expect(within(conflict).getByText("Conflict")).toBeVisible();
    expect(screen.queryByRole("button", { name: /post First/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "City, 12:10, post Later" })).toBeVisible();

    fireEvent.click(conflict);
    const dialog = screen.getByRole("dialog", { name: "12:00: 2 posts in one slot" });
    expect(within(dialog).getByRole("button", { name: "First" })).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Second" }));
    expect(screen.getByRole("dialog", { name: "Post, 12:00" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Change time" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Delete post" })).toBeVisible();
  });

  it.each(["PUBLISHED", "SCHEDULED"] as const)("keeps a published post and a %s post separate", (status) => {
    show({}, [], [{ ...post("First", "12:00"), status: "PUBLISHED" }, { ...post("Second", "12:00"), status }], "as is");
    expect(screen.queryByRole("button", { name: /posts in one slot/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "City, 12:00, post First" })).toBeVisible();
    expect(screen.getByRole("button", { name: "City, 12:00, post Second" })).toBeVisible();
  });

  it("closes the conflict list when refreshed data has only one scheduled post", () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
    const first = post("First", "12:00");
    const second = post("Second", "12:00");
    const client = new QueryClient();
    const board = (publications: DashboardPublication[]) => <QueryClientProvider client={client}>
      <DayBoard calendar={{
        now: new Date(at("11:20")), refreshNow: vi.fn(), timezone: "UTC", days: ["2026-12-22"],
        channels: [{ id: "city", title: "City" }], postableChannels: [{ id: "city" }],
        items: calendarItems({ placements: [], publications }),
      } as unknown as DayCalendar} />
    </QueryClientProvider>;
    const { rerender } = render(board([first, second]));
    fireEvent.click(screen.getByRole("button", { name: "City, 12:00: 2 posts in one slot" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    rerender(board([first]));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "City, 12:00, post First" })).toBeVisible();
    rerender(board([first, second]));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "City, 12:00: 2 posts in one slot" }));
    fireEvent.click(screen.getByRole("button", { name: "Second" }));
    rerender(board([first]));
    fireEvent.click(screen.getByRole("button", { name: "City, 12:00, post First" }));
    expect(screen.getByRole("dialog", { name: "Post, 12:00" })).toBeVisible();
  });

  it("inside another window only shows the day and acts on it", () => {
    vi.setSystemTime(new Date(at("06:00")));
    const pick = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><DayBoard dayAction={(day, name) => <button onClick={() => pick(day)}>Pick {name}</button>} calendar={{
      now: new Date(at("06:00")), refreshNow: vi.fn(), timezone: "UTC", days: ["2026-12-22", "2026-12-23"], channels: [{ id: "city", title: "City" }], postableChannels: [{ id: "city" }],
      items: calendarItems({ placements: [ad()], publications: [post("morning", "10:34")] }), slots: { city: [slot("12:00"), slot("09:00", "AVAILABLE", 23)] },
    } as unknown as DayCalendar} /></QueryClientProvider>);
    expect(screen.getByRole("img", { name: /^City, 10:04, Ad Anna Kim/ })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "City, 10:34, post morning" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "City, 12:00: free" })).toBeDisabled();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Full week" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mon 21" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Today" }).parentElement).not.toHaveClass(styles.daysScrollable);
    fireEvent.click(screen.getByRole("button", { name: "Wed 23" }));
    fireEvent.click(screen.getByRole("button", { name: "Pick Wed 23" }));
    expect(pick).toHaveBeenCalledWith("2026-12-23");
  });

  it("shows the posts at once and narrows to ads only when asked", () => {
    show({}, undefined, undefined, "as is");
    expect(screen.getByRole("button", { name: "City, 10:34, post morning" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ads" }));
    expect(screen.queryByRole("button", { name: /morning/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All slots" }));
    expect(screen.getByRole("button", { name: "City, 10:34, post morning" })).toBeInTheDocument();
  });

  it("narrows to ad slots and shows every publication of the day on a tap", () => {
    show();
    // 08:00 has passed unsold: it stays till the end of the day, but is no longer offered or counted.
    expect(columns()).toEqual(["08:00", "10:00", "12:00", "15:00", "18:30"]);
    expect(screen.getByRole("img", { name: "City, 08:00: the time has passed" })).toHaveAttribute("data-tone", "past");
    expect(screen.queryByRole("button", { name: /08:00/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Free: 2 slots" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /morning/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All slots" }));
    expect(columns()).toEqual(["08:00", "10:00", "12:00", "15:00", "18:00"]);
    expect(screen.getByRole("button", { name: "City, 10:34, post morning" })).toBeEnabled();
    expect(screen.getByRole("heading", { name: "Free: 2 slots" })).toBeInTheDocument();
  });

  it("keeps the passed slots of a day that is over", () => {
    const slots = { city: [slot("08:00", "PAST"), slot("12:00", "PAST"), slot("18:30")] };
    show({ now: new Date(at("09:00", 23)), slots }, [], []);
    expect(columns()).toEqual(["08:00", "12:00", "18:30"]);
    expect(screen.getAllByRole("img", { name: /^City, .*: the time has passed$/ })).toHaveLength(3);
    expect(screen.getByRole("heading", { name: "No free slots" })).toBeInTheDocument();
  });

  it("gives a deal outside the slots a column with its time and leaves the slots and other channels alone", () => {
    const own = ad({ scheduledAt: at("12:00"), publishedAt: null, violation: null, paid: false });
    const slots = Object.fromEntries(["city", "sea"].map((id) => [id, [slot("10:10"), slot("14:10")]]));
    show({ now: new Date(at("06:00")), channels: [{ id: "city", title: "City" }, { id: "sea", title: "Sea" }] as never, slots }, [own], [post("swap", "15:05", "VP")]);
    expect(columns()).toEqual(["10:10", "12:00", "14:10", "15:05"]);
    expect(screen.getByRole("heading", { name: "Free: 4 slots" })).toBeInTheDocument();
    const cell = screen.getByRole("button", { name: /^City, 12:00, Ad Anna Kim.*unpaid$/ }).closest("div")!;
    expect(cell).toHaveStyle({ gridColumn: "3", gridRow: "2 / span 1" });
    expect(cell.querySelectorAll("a, button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "City, 10:10: free" }).closest("div")!.querySelectorAll("a, button")).toHaveLength(1);
    expect(screen.queryByLabelText(/^Sea, 12:00/)).toBeNull();
    expect(screen.queryByText(/outside the schedule/)).toBeNull();
  });

  it("keeps that column among all publications, apart from the posts of the same hour", () => {
    const own = ad({ scheduledAt: at("12:00"), publishedAt: null, actualTopMinutes: null, projectedTopMinutes: 10, coveredBy: post("lunch", "12:10") });
    const slots = Object.fromEntries(["city", "sea"].map((id) => [id, [slot("10:10"), slot("12:00")]])) as DayCalendar["slots"];
    show({ now: new Date(at("06:00")), channels: [{ id: "city", title: "City" }, { id: "sea", title: "Sea" }] as never, slots: { ...slots, city: [slot("10:10")] } },
      [own], [post("lunch", "12:10"), { ...post("tea", "12:20"), channelId: "sea" }]);
    fireEvent.click(screen.getByRole("button", { name: "All slots" }));
    expect(columns()).toEqual(["10:00", "12:00", "12:10"]);
    const deal = screen.getByRole("button", { name: /^City, 12:00, Ad Anna Kim, 1\/24, will stay on top 10 min instead of 1 h: at 12:10 an ordinary post comes out/ });
    expect(deal.closest("div")).toHaveStyle({ gridColumn: "3" });
    expect(deal.closest("div")!.querySelectorAll("a, button")).toHaveLength(1);
    expect(deal).toHaveTextContent("at 12:10 post");
    expect(deal).toHaveTextContent("on top 10 min: at 12:10 an ordinary post comes out");
    // A free place of the same minute stands in the same column.
    expect(screen.getByRole("button", { name: "Sea, 12:00: free" }).closest("div")).toHaveStyle({ gridColumn: "3" });
    expect(screen.getByRole("button", { name: "City, 12:10, post lunch" }).closest("div")).toHaveStyle({ gridColumn: "4" });
  });

  // Times are stored in UTC and the schedule is in Kyiv: ads at 10:10, 14:10 and 18:10, content in between.
  it.each([
    ["ten minutes before a content slot", "10:00", "12:00"],
    ["with no slot near", "13:00", "15:00"],
    ["exactly on a content slot", "11:10", "13:10"],
  ])("shows a deal %s with its own time, never as a deal of an ad slot", (_, utc, kyiv) => {
    const adSlots = [slot("08:10"), slot("12:10"), slot("16:10")];
    show({ timezone: "Europe/Kyiv", now: new Date(at("06:00")), slots: { city: adSlots } },
      [ad({ scheduledAt: at(utc), publishedAt: null, violation: null })], [post("content", "10:10"), post("lunch", "11:10")]);
    expect(columns()).toEqual(["10:10", "14:10", "18:10", kyiv].sort());
    expect(screen.getByRole("heading", { name: "Free: 3 slots" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(`^City, ${kyiv}, Ad Anna Kim`) })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "All slots" }));
    expect(columns()).toContain(kyiv);
    expect(screen.getByRole("button", { name: new RegExp(`^City, ${kyiv}, Ad Anna Kim`) })).toBeVisible();
  });

  it("keeps a VP in the slot it was planned for when it came out a little later", () => {
    show({ slots: { city: [slot("10:00", "PAST"), slot("18:30")] } }, [], [{ ...post("swap", "10:03", "VP"), scheduledAt: at("10:00") }]);
    expect(screen.getByRole("button", { name: "City, 10:03, VP swap" })).toBeVisible();
    expect(columns()).toEqual(["10:00", "18:30"]);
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
    expect(columns()).toEqual(["00:03", "10:10"]);
    fireEvent.click(screen.getByRole("button", { name: "Wed 23" }));
    expect(screen.queryByLabelText(name)).toBeNull();
  });

  it("shows a deal of a channel without a schedule", () => {
    show({ slots: {} }, [ad()], [post("swap", "15:00", "VP")]);
    expect(columns()).toEqual(["10:00", "15:00"]);
    expect(screen.getByRole("button", { name: /10:04, Ad Anna Kim/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /15:00, VP swap/ })).toBeVisible();
  });

  it("does not offer a hidden deal or a post this app does not manage", () => {
    show({}, [ad({ title: "", paid: null })], [{ ...post("swap", "15:00", "VP"), managedPostId: null }]);
    expect(screen.getByRole("img", { name: /^City, 10:04, Ad, 1\/24/ })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /VP swap/ })).toBeInTheDocument();
  });

  it("marks a broken format, keeps the ad in the slot it was sold for and opens its deal", () => {
    const onOpenSale = show({}, [ad({ coveredBy: post("morning", "10:34") })]);
    const cell = screen.getByRole("button", { name: "City, 10:04, Ad Anna Kim, 1/24, on top 30 min instead of 1 h: at 10:34 an ordinary post comes out, paid" });
    expect(cell).toHaveAttribute("data-bad", "true");
    expect(cell).toHaveTextContent("Anna Kim1/24at 10:34 post");
    fireEvent.click(cell);
    expect(onOpenSale).toHaveBeenCalledWith("sale-1");
  });

  // The server counted the minutes to another post, or the ad was deleted: a guess here would name the wrong one.
  it.each([
    ["an overdue post", { actualTopMinutes: 40, coveredBy: { ...post("real", "10:44"), status: "PUBLISHED" as const } }, /on top 40 min instead of 1 h: at 10:44 an ordinary post came out/],
    ["a post after the ad was deleted", { actualTopMinutes: 10, deletedAt: at("10:14"), coveredBy: null }, /on top 10 min instead of 1 h, paid$/],
  ])("does not blame %s for a short top", (_, over, name) => {
    show({}, [ad(over)], [post("overdue", "10:20")]);
    expect(screen.getByRole("button", { name })).toBeVisible();
    expect(screen.queryByText(/10:20/)).toBeNull();
  });

  it("never shows an unknown time on top as fine", () => {
    for (const over of [{ reason: "UNSYNCED", actualTopMinutes: null }, { reason: "NO_NEXT_POST", actualTopMinutes: null }] as const)
      expect(shortFormat(ad({ violation: null, ...over }), false)).toEqual(["1/24", "→?"]);
    // Minutes counted without fresh data are told (#227), but the format stays unconfirmed.
    expect(shortFormat(ad({ violation: null, reason: "UNSYNCED" }), false)).toEqual(["1/24", "→30m"]);
    show({}, [ad({ violation: null, reason: "UNSYNCED", actualTopMinutes: null, paid: false, hasPost: false })]);
    const cell = screen.getByRole("button", { name: /time on top unknown: no fresh data.*unpaid$/ });
    expect(cell).not.toHaveAttribute("data-bad", "true");
    fireEvent.mouseEnter(cell.parentElement!);
    expect(screen.getByText("time on top unknown: no fresh data")).toBeVisible();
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
      const vp = screen.getByRole("button", { name: /^NEWS, CARDS, 15:00, VP Koby, ≈ 1.6k views$/ });
      expect(vp.closest("div")).toHaveStyle({ gridRow: "3 / span 2" });
      expect(vp).toHaveTextContent("+13");
    });

    it("stays one block in its slot after the channels came out seconds apart on a day that is over", () => {
      const out = (channelId: string, second: string): DashboardPublication =>
        ({ ...swap(channelId), status: "PUBLISHED", at: at("10:10").replace("00.000", second), scheduledAt: at("10:10") });
      const slots = Object.fromEntries(channels.map(({ id }) => [id, [slot("10:10", "PAST")]]));
      show({ now: new Date(at("09:00", 23)), channels: channels as never, slots }, [], [out("news", "03.485"), out("cards", "03.648")]);
      expect(columns()).toEqual(["10:10"]);
      expect(screen.getByRole("img", { name: /^NEWS, CARDS, 10:10, VP Koby/ }).closest("div")).toHaveStyle({ gridRow: "3 / span 2" });
      expect(screen.getAllByRole("img", { name: /the time has passed/ })).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "All slots" }));
      expect(columns()).toEqual(["10:10"]);
      expect(screen.getByRole("img", { name: /^NEWS, CARDS, 10:10, VP Koby/ }).closest("div")).toHaveStyle({ gridRow: "3 / span 2" });
    });

    it("has its own column among all publications, so posts of the same hour do not tear it", () => {
      show({ channels: channels as never, slots }, channels.map(({ id }) => deal(id)), [{ ...post("lunch", "12:10"), channelId: "news" }]);
      fireEvent.click(screen.getByRole("button", { name: "All slots" }));
      expect(columns()).toEqual(["12:00", "12:10", "18:00"]);
      expect(screen.getByRole("button", { name: /^CITY, NEWS, CARDS, 12:00/ }).closest("div")).toHaveStyle({ gridRow: "2 / span 3" });
      expect(screen.queryByText("taken")).toBeNull();
      cleanup();
      // Another client's ad of the same minute joins that column.
      show({ channels: channels as never, slots: { city: [slot("10:00")] } },
        [deal("city"), deal("news"), deal("cards", { id: "other", adSaleId: "sale-2", partner: { name: "Oleg", username: null, photoUrl: null } })], []);
      expect(columns()).toEqual(["10:00", "12:00"]);
      const block = screen.getByRole("button", { name: /^CITY, NEWS, 12:00/ }).closest("div")!;
      expect(screen.getByRole("button", { name: /Ad Oleg/ }).closest("div")!.style.gridColumn).toBe(block.style.gridColumn);
    });

    it.each(["Ads", "All slots"])("keeps a VP whole beside another sale of the same minute in one of its channels: %s", (mode) => {
      const other = deal("news", { id: "other", adSaleId: "sale-2", partner: { name: "Oleg", username: null, photoUrl: null } });
      show({ channels: channels as never, slots: Object.fromEntries(channels.map(({ id }) => [id, [slot("15:00", "OCCUPIED"), slot("18:30")]])) },
        [{ ...other, scheduledAt: at("15:00") }], channels.map(({ id }) => swap(id)));
      if (mode === "All slots") fireEvent.click(screen.getByRole("button", { name: mode }));
      expect(columns()).toEqual(["15:00", mode === "Ads" ? "18:30" : "18:00"]);
      const vp = screen.getByRole("button", { name: /^CITY, NEWS, CARDS, 15:00, VP Koby/ }).closest("div")!;
      expect(vp).toHaveStyle({ gridColumn: "2", gridRow: "2 / span 3" });
      // The other sale stands beside it under the same time, and the next column makes room.
      expect(screen.getByRole("button", { name: /^NEWS, 15:00, Ad Oleg/ }).closest("div")).toHaveStyle({ gridColumn: "3", gridRow: "3 / span 1" });
      expect(screen.getByText("15:00", { selector: "span" })).toHaveStyle({ gridColumn: "2 / span 2" });
      expect(screen.getByRole("button", { name: "CITY, 18:30: free" }).closest("div")).toHaveStyle({ gridColumn: "4" });
      // The rows without that sale keep an empty cell there.
      expect([...vp.parentElement!.querySelectorAll<HTMLElement>("div:empty")].map(({ style }) => [style.gridColumn, style.gridRow]))
        .toEqual([["3", "2 / span 1"], ["3", "4 / span 1"]]);
    });

    it("lays two VPs of one minute side by side and gives the rows without both the whole width", () => {
      const second = (channelId: string) => ({ ...swap(channelId), id: `second-${channelId}`, promotion: { id: "plan:two", arrivals: null, partner: { name: "Lena", username: null, photoUrl: null } } });
      show({ channels: [...channels, { id: "sea", title: "SEA" }] as never, slots: { sea: [slot("15:00")] } }, [],
        [swap("city"), swap("news"), second("news"), second("cards")]);
      expect(columns()).toEqual(["15:00"]);
      expect(screen.getByRole("button", { name: /^CITY, NEWS, 15:00, VP Koby/ }).closest("div")).toHaveStyle({ gridColumn: "2", gridRow: "2 / span 2" });
      expect(screen.getByRole("button", { name: /^NEWS, CARDS, 15:00, VP Lena/ }).closest("div")).toHaveStyle({ gridColumn: "3", gridRow: "3 / span 2" });
      expect(screen.getByRole("button", { name: "SEA, 15:00: free" }).closest("div")).toHaveStyle({ gridColumn: "2 / span 2" });
    });

    it("never names two columns alike when a post stands at the very time of a VP outside the slots", () => {
      show({ channels: channels as never, slots: {} }, [],
        [swap("city"), swap("news"), { ...post("tea", "15:00"), channelId: "cards" }, { ...post("late", "15:40"), channelId: "news" }]);
      fireEvent.click(screen.getByRole("button", { name: "All slots" }));
      expect(columns()).toEqual(["15:00", "15:40"]);
      const place = (name: RegExp) => screen.getByRole("button", { name }).closest("div")!.style.gridColumn;
      expect([place(/VP Koby/), place(/post tea/), place(/post late/)]).toEqual(["2", "2", "3"]);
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
      const late = deal("news", { projectedTopMinutes: 10, violation: true, reason: "TOP_SHORT", coveredBy: post("Lunch", "12:10") });
      show({ channels: channels as never, slots }, [deal("city"), late, deal("cards")], []);
      const block = screen.getByRole("button", { name: /will stay on top 10 min instead of 1 h/ });
      expect(block).toHaveAttribute("data-bad", "true");
      fireEvent.mouseEnter(block.parentElement!);
      expect(screen.getByText("NEWS: will stay on top 10 min instead of 1 h")).toBeVisible();
      expect(screen.getByText("12:10, an ordinary post: Lunch")).toBeVisible();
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
    ]);
    // A post is placed in a window over the board, so its row is not a link.
    expect(within(sheet).getByRole("button", { name: "navigation.create.post" })).toBeInTheDocument();
  });

  it("opens the sale of a free slot over the main page, with its channel and time; no row leaves the page", async () => {
    window.history.replaceState(null, "", "/new");
    show({}, undefined, undefined, "ads", true);
    fireEvent.click(screen.getByRole("button", { name: "City, 18:30: free" }));
    const sheet = screen.getByRole("dialog", { name: "today, 18:30" });
    expect(within(sheet).queryAllByRole("link")).toEqual([]);
    for (const kind of ["mutual", "post"]) expect(within(sheet).getByRole("button", { name: `navigation.create.${kind}` })).toBeVisible();
    fireEvent.click(within(sheet).getByRole("button", { name: "navigation.create.sale" }));
    expect(await screen.findByRole("dialog", { name: "window sale" })).toHaveTextContent("city 2026-12-22T18:30:00.000Z");
    expect(window.location.pathname).toBe("/new");
  });

  it("warns about another ad's top and does not offer the place without the right to create", () => {
    access.isOwner = false;
    show({}, [ad({ topMinutes: 180, publishedAt: null })]);
    expect(screen.getByRole("button", { name: "City, 12:00: another ad is on top" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "City, 18:30: free" })).toBeDisabled();
  });

  it("does not open a place whose time came while the board stayed open", () => {
    const refreshNow = vi.fn();
    show({ refreshNow });
    vi.setSystemTime(new Date(at("12:01")));
    fireEvent.click(screen.getByRole("button", { name: "City, 12:00: free" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("12:00 has already passed. Pick another time.");
    expect(refreshNow).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "City, 18:30: free" }));
    expect(screen.getByRole("dialog", { name: "today, 18:30" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("clears a conflict when the first scheduled time passes without any free slots", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(at("11:59")));
    const items = calendarItems({ placements: [], publications: [post("first", "12:00"), post("second", "12:00")] });
    const Live = () => {
      const [now, setNow] = useState(new Date());
      const [refreshNow] = useState(() => () => setNow(new Date()));
      return <DayBoard calendar={{
        now, refreshNow, timezone: "UTC", days: ["2026-12-22"], channels: [{ id: "city", title: "City" }],
        postableChannels: [], items, slots: {},
      } as unknown as DayCalendar} />;
    };
    render(<Live />);
    fireEvent.click(screen.getByRole("button", { name: /posts in one slot/ }));
    expect(screen.getByRole("dialog")).toBeVisible();
    act(() => { vi.advanceTimersByTime(60_100); });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /posts in one slot/ })).not.toBeInTheDocument();
  });

  it("closes the expired place menu and still clears a later conflict", () => {
    vi.useFakeTimers();
    const items = calendarItems({ placements: [], publications: [post("first", "12:01"), post("second", "12:01")] });
    const Live = () => {
      const [now, setNow] = useState(new Date(at("11:59")));
      const [refreshNow] = useState(() => () => setNow(new Date()));
      return <DayBoard onOpenSale={vi.fn()} calendar={{ now, refreshNow, timezone: "UTC", days: ["2026-12-22"], channels: [{ id: "city", title: "City" }],
        postableChannels: [{ id: "city" }], items, slots: { city: [slot("12:00")] } } as unknown as DayCalendar} />;
    };
    vi.setSystemTime(new Date(at("11:59")));
    render(<Live />);
    fireEvent.click(screen.getByRole("button", { name: "City, 12:00: free" }));
    act(() => { vi.advanceTimersByTime(59_000); });
    expect(screen.getByRole("dialog", { name: "today, 12:00" })).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("12:00 has already passed");
    expect(screen.getByRole("img", { name: "City, 12:00: the time has passed" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /posts in one slot/ })).toBeVisible();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.queryByRole("button", { name: /posts in one slot/ })).not.toBeInTheDocument();
  });

  // In Kyiv the clock goes back at 04:00 on October 25: 03:30 is both 00:30 and 01:30 UTC.
  it.each(["Ads", "All slots"])("keeps both 03:30 of the night the clock goes back: %s", (mode) => {
    const night = (time: string) => `2026-10-25T${time}:00.000Z`;
    const both = ["00:30", "01:30"].map((time) => ({ ...slot(time), slotId: "night", scheduledAt: night(time) }));
    show({ timezone: "Europe/Kyiv", now: new Date("2026-10-24T12:00:00Z"), days: ["2026-10-25"], slots: { city: both } },
      [], [{ ...post("first", "00:30", "VP"), at: night("00:30") }]);
    if (mode === "All slots") fireEvent.click(screen.getByRole("button", { name: mode }));
    const [label, column] = mode === "Ads" ? ["03:30", "3"] : ["03:00", "3"];
    expect(screen.getByText(label, { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText(`${label} (2)`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "City, 03:30, VP first" }).closest("div")).toHaveStyle({ gridColumn: "2" });
    expect(screen.getByRole("button", { name: "City, 03:30: free" }).closest("div")).toHaveStyle({ gridColumn: column });
    expect(screen.getByRole("heading", { name: "Free: 1 slot" })).toBeInTheDocument();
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
    // Before and after its time: without the right to sales this is all a sold slot says.
    show({ slots: { city: [slot("08:00", "OCCUPIED"), slot("20:00", "OCCUPIED")] } }, [], [post("tea", "20:20")]);
    expect(screen.getAllByText("taken")).toHaveLength(2);
    expect(screen.queryByRole("img", { name: /passed/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All slots" }));
    expect(screen.getAllByText("taken")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "City, 20:20, post tea" })).toBeInTheDocument();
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

it("does not offer cached weekly slots while their check is pending", () => {
  const client = new QueryClient();
  const range = { from: at("00:00", 21), to: at("00:00", 28) };
  client.setQueryData(["telegram-publication-schedules", "calendar", "dashboard", "ws", ["city"], range],
    { placements: [], publications: [], adSlotsByChannel: { city: [slot("18:30")] } });
  client.setQueryData(["telegram-publication-schedules", "occurrences", "city", range, "ws", ""], []);
  reads.dashboardCalendar.mockImplementation(() => new Promise(() => {}));
  reads.occurrences.mockImplementation(() => new Promise(() => {}));
  const calendar = { now: new Date(at("11:20")), timezone: "UTC", channels: [{ id: "city", title: "City" }] } as unknown as DayCalendar;
  render(<QueryClientProvider client={client}><WeekSlots calendar={calendar} day="2026-12-22" entry={() => null} canCreate={() => true} onCreate={vi.fn()} onClose={vi.fn()} /></QueryClientProvider>);
  expect(screen.getByText("Checking availability…")).toBeVisible();
  expect(screen.queryByRole("button", { name: /18:30.*free/ })).not.toBeInTheDocument();
});

it("keeps cached weekly events visible after a failed check", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const range = { from: at("00:00", 21), to: at("00:00", 28) };
  client.setQueryData(["telegram-publication-schedules", "calendar", "dashboard", "ws", ["city"], range],
    { placements: [ad()], publications: [], adSlotsByChannel: { city: [slot("18:30")] } });
  client.setQueryData(["telegram-publication-schedules", "occurrences", "city", range, "ws", ""], []);
  reads.dashboardCalendar.mockRejectedValue(new Error("offline"));
  reads.occurrences.mockResolvedValue([]);
  const calendar = { now: new Date(at("11:20")), timezone: "UTC", channels: [{ id: "city", title: "City" }] } as unknown as DayCalendar;
  render(<QueryClientProvider client={client}><WeekSlots calendar={calendar} day="2026-12-22" entry={() => <span>Cached event</span>} canCreate={() => true} onCreate={vi.fn()} onClose={vi.fn()} /></QueryClientProvider>);
  expect(await screen.findByText("Load failed. Retry")).toBeVisible();
  expect(screen.getByText("Cached event")).toBeVisible();
  expect(screen.queryByRole("button", { name: /18:30.*free/ })).not.toBeInTheDocument();
});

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

it("shows the advertised channel on a weekly deal card", async () => {
  reads.dashboardCalendar.mockResolvedValue({ placements: [ad({ leads: { count: null, unitPrice: null, currency: "UAH", channel: "Mirror" } })],
    advertisedChannels: [{ title: "Mirror", photoUrl: "https://example.test/channel.jpg", placementIds: ["ad-1"] }],
    publications: [], adSlotsByChannel: { city: [slot("18:30")] }, carriedTops: [] });
  reads.occurrences.mockResolvedValue([]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  const card = await week.findByLabelText(/Ad Anna Kim/);
  expect(card.querySelector('[data-advertised-avatar] img')).toHaveAttribute("src", "https://example.test/channel.jpg");
  expect(within(card).getByText("Ad")).toBeVisible();
  expect(within(card).getByText("1/24")).toBeVisible();
  expect(within(card).getByText("→30m")).toBeVisible();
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

it("names the channels of the week without emoji, like the rest of the board", async () => {
  reads.dashboardCalendar.mockResolvedValue({ publications: [], placements: [], adSlotsByChannel: { city: [slot("18:30")] } });
  reads.occurrences.mockResolvedValue([]);
  show({ channels: [{ id: "city", title: "🏙 City" }, { id: "sea", title: "Sea 🌊" }] as never });
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  expect(await week.findByRole("button", { name: /18:30.*free/ })).toHaveAccessibleName(/^City,/);
  fireEvent.click(week.getByRole("button", { name: "Channel" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
    expect.stringMatching(/City$/), expect.stringMatching(/Sea$/),
  ]);
  expect(screen.queryByText(/🏙|🌊/)).toBeNull();
});

it("keeps past entries read-only and future entries editable in the same week", async () => {
  reads.dashboardCalendar.mockResolvedValue({ placements: [
    ad({ id: "old", title: "Past", scheduledAt: at("10:00", 21), publishedAt: at("10:00", 21) }),
    ad({ id: "future", title: "Future", scheduledAt: at("10:00", 23), publishedAt: null }),
  ], publications: [], adSlotsByChannel: {} });
  reads.occurrences.mockResolvedValue([]);
  show({ days: ["2026-12-21"] });
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  expect(await week.findByRole("img", { name: /Ad Past/ })).toBeVisible();
  expect(week.getByRole("button", { name: /Ad Future/ })).toBeVisible();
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

it("shows a VP that came out late in the week at its planned time, like the day board", async () => {
  reads.dashboardCalendar.mockResolvedValue({
    placements: [], publications: [{ ...post("swap", "10:12", "VP"), status: "PUBLISHED", scheduledAt: at("10:10") }],
    adSlotsByChannel: { city: [slot("10:10", "PAST")] },
  });
  reads.occurrences.mockResolvedValue([]);
  show();
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  expect(await week.findByLabelText(/10:12, VP swap/)).toBeVisible();
  expect(week.getAllByRole("rowheader").map((node) => node.textContent)).toEqual(["10:10"]);
});

it.each([
  ["came out late, in the minute of another ad slot", { at: at("10:12"), scheduledAt: at("10:10") }, ["10:10", "10:12"], "10:10"],
  ["has no known plan and a slot of another minute", { at: at("10:12") }, ["10:10"], "10:12"],
] as const)("puts a VP that %s in the same column of the day and row of the week", async (_, times, marked, expected) => {
  // The server marks every slot the post took: the planned one and the one it came out in.
  const slots = { city: marked.map((time) => ({ ...slot(time, "OCCUPIED"), postId: "swap" })) };
  const swap: DashboardPublication = { ...post("swap", "10:12", "VP"), status: "PUBLISHED", ...times };
  reads.dashboardCalendar.mockResolvedValue({ placements: [], publications: [swap], adSlotsByChannel: slots });
  reads.occurrences.mockResolvedValue([]);
  show({ slots }, [], [swap]);
  const board = buildBoard({ mode: "ads", day: "2026-12-22", timezone: "UTC", now: new Date(at("11:20")), channelIds: ["city"], items: [swap], slots });
  expect(board.labels.filter((_label, index) => board.rows[0].cells[index].items.length)).toEqual([expected]);
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  await week.findByLabelText(/10:12, VP swap/);
  const rows = week.getAllByRole("row").filter((row) => within(row).queryByLabelText(/10:12, VP swap/));
  expect(rows.map((row) => within(row).getByRole("rowheader").textContent)).toEqual([expected]);
});

it("shows a channel without a photo by one initial, like the rest of the board", () => {
  show({ channels: [{ id: "city", title: "Big City" }] } as unknown as Partial<DayCalendar>, [], []);
  expect(screen.getByRole("link", { name: "Big City" })).toHaveTextContent(/^B$/);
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

it("checks the clock when a slot of the week is pressed and keeps both 03:30 of an autumn night", async () => {
  const night = (time: string) => `2026-10-25T${time}:00.000Z`;
  const slots = ["00:30", "01:30"].map((time) => ({ ...slot(time), slotId: "night", scheduledAt: night(time) }));
  reads.dashboardCalendar.mockResolvedValue({
    placements: [], publications: [{ ...post("first", "00:30", "VP"), at: night("00:30") }], adSlotsByChannel: { city: slots },
  });
  reads.occurrences.mockResolvedValue([]);
  show({ timezone: "Europe/Kyiv", now: new Date("2026-10-24T12:00:00Z"), days: ["2026-10-24"], slots: {} }, [], []);
  fireEvent.click(screen.getByRole("button", { name: "Full week" }));
  const week = within(screen.getByRole("dialog", { name: "Slot calendar" }));
  const free = await week.findByRole("button", { name: "City, Oct 25, 03:30: free" });
  expect(week.getByLabelText(/03:30, VP first/)).toBeVisible();
  expect(week.getAllByRole("rowheader").map((node) => node.textContent)).toEqual(["03:30"]);
  vi.setSystemTime(new Date(night("01:31")));
  fireEvent.click(free);
  // The week stays open and says it itself; the choice of what to create does not open.
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(week.getByRole("alert")).toHaveTextContent("03:30 has already passed");
});

it("opens the post window of a free slot over the board instead of leaving the page", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "City, 12:00: free" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "today, 12:00" })).getByRole("button", { name: "navigation.create.post" }));
  expect(screen.getByText("Post: today, 12:00")).toBeInTheDocument();
});

describe("a deal hint on the board", () => {
  const two = [{ id: "city", title: "City" }, { id: "town", title: "Town" }];
  const channels = two.map(({ id }) => ({ channelId: id }));
  const deal = channels.map(({ channelId }) => ad({
    id: channelId, channelId, violation: null, reason: "UNSYNCED", actualTopMinutes: 120,
    partner: { name: "@Dimaa0022", username: "dimaa0022", photoUrl: null },
    leads: { count: null, unitPrice: "7", currency: "UAH", channel: "Mirror" },
  }));

  it("shows paid placement deals as a green badge in the price row", () => {
    show({}, [ad({ paid: true, price: "1500", currency: "UAH" })], []);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /Ad Anna Kim/ }).parentElement!);
    const row = screen.getByText("Price").parentElement!;
    expect(within(row).getByText("paid")).toHaveAttribute("data-payment", "paid");
  });

  it("keeps the paid badge for a deal without a displayable sum", () => {
    show({}, [ad({ paid: true, price: "0", currency: "UAH" })], []);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /Ad Anna Kim/ }).parentElement!);
    expect(within(screen.getByText("Payment").parentElement!).getByText("paid")).toHaveAttribute("data-payment", "paid");
  });

  it.each(["n", "system-all"])("shows the network icon and name for %s", (id) => {
    show({ channels: two, postableChannels: two, networks: [{ id, name: "All", iconPresentation: { type: "unicode", value: "🌐" }, channels: two }] } as unknown as Partial<DayCalendar>, deal, []);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /^All,/ }).parentElement!);
    const row = screen.getByText("Network").parentElement!;
    expect(row).toHaveTextContent("🌐");
    expect(row).toHaveTextContent("All");
  });

  it("shows the advertised channel photo beside its name", () => {
    const items = calendarItems({ placements: [deal[0]], publications: [], advertisedChannels: [
      { title: "A very long advertised channel name", photoUrl: "https://example.test/channel.jpg", placementIds: ["city"] },
    ] });
    show({ items }, [], []);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /Ad @Dimaa0022/ }).parentElement!);
    const row = screen.getByText("Advertises").parentElement!;
    expect(row.querySelector('img[src="https://example.test/channel.jpg"]')).toBeInTheDocument();
    expect(within(row).getByText("A very long advertised channel name")).toBeVisible();
  });

  it.each([false, true])("shows an advertised channel on a deal card (multi-channel: %s)", (multiple) => {
    const items = calendarItems({ placements: deal, publications: [], advertisedChannels: [
      { title: "Mirror", photoUrl: "https://example.test/channel.jpg", placementIds: ["city", "town"] },
    ] });
    show({ items: multiple ? items : [items[0]], channels: two as never }, [], []);
    expect(screen.getByRole("button", { name: /Ad @Dimaa0022/ }).querySelector('[data-advertised-avatar] img')).toHaveAttribute("src", "https://example.test/channel.jpg");
  });

  it("does not show an advertised channel avatar when the channel is unknown", () => {
    show({}, [ad({ leads: { count: null, unitPrice: null, currency: "UAH", channel: null } })], []);
    expect(screen.getByRole("button", { name: /Ad Anna Kim/ }).querySelector('[data-advertised-avatar]')).toBeNull();
  });

  it("keeps a channel photo when another placement has only its name", () => {
    const items = calendarItems({ placements: deal, publications: [], advertisedChannels: [
      { title: "Mirror", photoUrl: "https://example.test/channel.jpg", placementIds: ["city"] },
      { title: "Mirror", photoUrl: null, placementIds: ["town"] },
    ] });
    show({ items, channels: two as never }, [], []);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /Ad @Dimaa0022/ }).parentElement!);
    expect(screen.getByText("Advertises").parentElement!.querySelector('img[src="https://example.test/channel.jpg"]')).toBeInTheDocument();
  });

  it("keeps distinct same-named channels in the same deal", () => {
    const items = calendarItems({ placements: deal, publications: [], advertisedChannels: [
      { title: "Mirror", channelId: "one", photoUrl: "https://example.test/one.jpg", placementIds: ["city"] },
      { title: "Mirror", channelId: "two", photoUrl: "https://example.test/two.jpg", placementIds: ["town"] },
    ] });
    show({ items, channels: two as never }, [], []);
    fireEvent.mouseEnter(screen.getByRole("button", { name: /Ad @Dimaa0022/ }).parentElement!);
    const row = screen.getByText("Advertises").parentElement!;
    expect(row.querySelector('img[src="https://example.test/one.jpg"]')).toBeInTheDocument();
    expect(row.querySelector('img[src="https://example.test/two.jpg"]')).toBeInTheDocument();
  });

  it("names the network, says requests, counts the time on top and shows one name once", () => {
    show({ channels: two, postableChannels: two, networks: [{ id: "n", name: "Залив", channels: two }] } as unknown as Partial<DayCalendar>, deal, []);
    const cell = screen.getByRole("button", { name: /^Залив,/ });
    fireEvent.mouseEnter(cell.parentElement!);
    const tip = screen.getByText("Network").parentElement!.parentElement!;
    expect(tip).toHaveTextContent("NetworkЗалив");
    expect(tip).toHaveTextContent("Advertises");
    expect(tip).toHaveTextContent("Mirror");
    expect(tip).toHaveTextContent(/Requests.*7.*each/);
    expect(tip).toHaveTextContent("Topon top 2 h");
    expect(tip).not.toHaveTextContent("Payment");
    expect(tip).not.toHaveTextContent("fresh data");
    expect(tip.textContent!.toLowerCase().split("dimaa0022")).toHaveLength(2);
  });
});
