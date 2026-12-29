import type { DashboardAdPlacement, DashboardPublication } from "@telegram-system/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { boardDays, boardRange, boardStripDays, calendarItems, chosenFormat, formatCheck } from "./day-calendar-model";
import { useChannelOrder } from "./use-channel-order";
import { useDayCalendar } from "./use-day-calendar";

const read = vi.hoisted(() => vi.fn((..._args: unknown[]) => ({})));
const listOptions = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ telegramChannelNetworksApi: { listOptions } }));
// The real hook, wrapped so that one test can stand in for it.
vi.mock("./use-channel-order", async (original) => {
  const { useChannelOrder: real } = await original<typeof import("./use-channel-order")>();
  return { useChannelOrder: vi.fn(real) };
});
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "ws" } }) }));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "UTC" }));
vi.mock("@/lib/features/telegram/use-dashboard-calendar", () => ({ useDashboardCalendar: read }));
const owned = vi.hoisted(() => ({ channels: [] as Array<{ id: string; title: string; isTest?: boolean; currentSubscribersCount?: number }> }));
const CHANNELS = [{ id: "city", title: "City", currentSubscribersCount: 9 }, { id: "lab", title: "Lab", isTest: true },
    { id: "sea", title: "Test drive", isTest: false, currentSubscribersCount: 5 }, { id: "town", title: "Town", currentSubscribersCount: 1 }];
vi.mock("@/components/features/growth/ad-sales/use-ad-sales-channels", () => ({
  useAdSalesChannels: () => ({ query: {}, channels: owned.channels, saleableChannels: owned.channels }),
}));

const ad = (over: Partial<DashboardAdPlacement> = {}): DashboardAdPlacement => ({
  id: "ad-1", channelId: "city", adSaleId: "sale-1", title: "Anna Kim", scheduledAt: "2026-12-22T08:00:00.000Z",
  publishedAt: null, topMinutes: 60, feedHours: 24, permanent: false, plannedDeleteAt: null, deletedAt: null,
  actualTopMinutes: null, projectedTopMinutes: null, violation: null, reason: null, paid: true, hasPost: true, ...over,
});
const publication = (over: Partial<DashboardPublication>): DashboardPublication => ({
  id: "post-1", channelId: "city", title: "Morning", kind: "CONTENT", status: "SCHEDULED", at: "2026-12-22T09:00:00.000Z", managedPostId: "post-1", ...over,
});

describe("day calendar", () => {
  it("keeps five past days before today in the day-board strip", () => {
    expect(boardStripDays("UTC", new Date("2026-12-29T11:00:00Z"))).toEqual([
      "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28",
      "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02",
    ]);
  });
  it("reads five whole local days, also over a clock change", () => {
    const days = boardDays("Europe/Kyiv", new Date("2026-10-22T22:30:00Z"));
    expect(days).toEqual(["2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27"]);
    expect(boardRange(days, "Europe/Kyiv")).toEqual({ from: "2026-10-22T21:00:00.000Z", to: "2026-10-27T22:00:00.000Z" });
  });

  it("lists an ad once, at its real time, and keeps an ad that has no post", () => {
    const published = ad({ publishedAt: "2026-12-22T08:04:00.000Z" });
    const items = calendarItems({
      placements: [ad({ id: "ad-2", hasPost: false, scheduledAt: "2026-12-22T12:00:00.000Z" }), published],
      publications: [publication({ id: "ad-1", kind: "AD", managedPostId: "m1", at: published.publishedAt! }), publication({})],
    });
    expect(items.map(({ id, at, managedPostId }) => [id, at, managedPostId])).toEqual([
      ["ad-1", published.publishedAt, "m1"], ["post-1", "2026-12-22T09:00:00.000Z", "post-1"], ["ad-2", "2026-12-22T12:00:00.000Z", null],
    ]);
  });

  it("attaches advertised channel pictures only to their placements", () => {
    const items = calendarItems({ placements: [ad(), ad({ id: "other" })], publications: [], advertisedChannels: [
      { title: "Mirror", photoUrl: "https://example.test/mirror.jpg", placementIds: ["ad-1"] },
    ] });
    expect(items.find(({ id }) => id === "ad-1")?.advertisedChannels).toEqual([{ title: "Mirror", photoUrl: "https://example.test/mirror.jpg" }]);
    expect(items.find(({ id }) => id === "other")?.advertisedChannels).toEqual([]);
  });

  it("writes the agreed format as top/feed", () => {
    expect(chosenFormat(ad(), true)).toBe("1/24");
    expect(chosenFormat(ad({ topMinutes: 30 }), true)).toBe("30 мин/24");
    expect(chosenFormat(ad({ feedHours: null, permanent: true }), true)).toBe("1/∞");
    expect(chosenFormat(ad({ topMinutes: null, feedHours: null }), true)).toBeNull();
  });

  it.each([
    [{ actualTopMinutes: 30, violation: true, reason: "TOP_SHORT" }, "bad", "в топе 30 мин вместо 1 ч"],
    [{ projectedTopMinutes: 30, violation: true, reason: "TOP_SHORT" }, "bad", "будет в топе 30 мин вместо 1 ч"],
    [{ publishedAt: "2026-12-22T08:00:00.000Z", deletedAt: "2026-12-22T10:00:00.000Z", violation: true, reason: "FEED_SHORT" }, "bad", "в ленте 2 ч вместо 24 ч"],
    [{ actualTopMinutes: 75, violation: false }, "ok", "в топе 1 ч 15 мин"],
    [{ reason: "UNSYNCED" }, "unknown", "время в топе неизвестно: нет свежих данных"],
    [{ actualTopMinutes: 90, reason: "UNSYNCED" }, "unknown", "в топе 1 ч 30 мин"],
    [{ reason: "NO_NEXT_POST" }, "unknown", "следующего поста ещё нет"],
    [{ topMinutes: null, reason: "NO_FORMAT" }, "unknown", "формат не указан"],
    [{ reason: "UNPUBLISHED" }, "unknown", "не вышла вовремя"],
    [{}, "unknown", "время в топе неизвестно"],
    [{ violation: false }, "unknown", "время в топе неизвестно"],
  ] as const)("says what the ad really gets: %o", (over, state, text) => {
    expect(formatCheck(ad(over), true)).toEqual({ state, text });
  });
});

describe("board channels", () => {
  const board = (skip?: number, selected?: string | null, includePastDays = false) => renderHook(() => useDayCalendar(skip, selected, { includePastDays }), {
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>,
  });
  beforeEach(() => { listOptions.mockReset(); read.mockClear(); owned.channels = CHANNELS; });

  it("reads the days further on, without a gap or a repeat", () => {
    const [first, second] = [board().result.current.days, board(5).result.current.days];
    expect(new Set([...first, ...second]).size).toBe(10);
    expect(Date.parse(second[0]) - Date.parse(first.at(-1)!)).toBe(86_400_000);
  });

  it("adds a past strip only when the day board asks, and fetches five days for the selection", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-29T11:00:00Z"));
      const defaultWindow = board().result.current;
      expect(defaultWindow.stripDays).toEqual(defaultWindow.days);
      expect(read.mock.calls.at(-1)?.[2]).toEqual({ from: "2026-12-29T00:00:00.000Z", to: "2027-01-03T00:00:00.000Z" });

      const first = board(undefined, null, true).result.current;
      expect(first.days).toHaveLength(5);
      expect(first.stripDays).toEqual(boardStripDays("UTC", first.now));
      expect(read.mock.calls.at(-1)?.[2]).toEqual({ from: "2026-12-29T00:00:00.000Z", to: "2027-01-03T00:00:00.000Z" });

      const past = board(undefined, "2026-12-28", true).result.current;
      expect(past.stripDays).toEqual(first.stripDays);
      expect(read.mock.calls.at(-1)?.[2]).toEqual({ from: "2026-12-28T00:00:00.000Z", to: "2027-01-02T00:00:00.000Z" });
    } finally { vi.useRealTimers(); }
  });

  it("keeps a selected date when today changes at midnight", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-22T23:59:00Z"));
      const { result } = renderHook(() => useDayCalendar(0, "2026-12-01"), {
        wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
      });
      expect(result.current.days[0]).toBe("2026-12-01");
      act(() => vi.advanceTimersByTime(120_000));
      expect(result.current.now.toISOString()).toBe("2026-12-23T00:00:00.050Z");
      expect(result.current.days[0]).toBe("2026-12-01");
    } finally { vi.useRealTimers(); }
  });

  it("leaves channels marked as test ones out, whatever their name is, and keeps a network together", async () => {
    listOptions.mockResolvedValue([{ id: "towns", name: "Towns", channels: [{ id: "town" }, { id: "city" }, { id: "lab" }] }]);
    const { result } = board();
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBeFalsy());
    expect(result.current.channels.map(({ id }) => id)).toEqual(["city", "town", "sea"]);
    // The same read before and after the networks arrive.
    expect(new Set(read.mock.calls.map((call: unknown[]) => String(call[1])))).toEqual(new Set(["city,sea,town"]));
  });

  it("does not wait for hanging networks for long", () => {
    vi.useFakeTimers();
    try {
      listOptions.mockReturnValue(new Promise(() => {}));
      const { result } = board();
      act(() => { vi.advanceTimersByTime(2900); });
      expect(result.current.loading).toBe(true);
      act(() => { vi.advanceTimersByTime(200); });
      expect(result.current.loading).toBeFalsy();
      expect(result.current.channels.map(({ id }) => id)).toEqual(["city", "sea", "town"]);
    } finally { vi.useRealTimers(); }
  });

  it("keeps the order it opened with when the networks answer late", async () => {
    vi.useFakeTimers();
    try {
      let answer: (value: unknown) => void = () => {};
      listOptions.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      const { result } = board();
      act(() => { vi.advanceTimersByTime(3100); });
      expect(result.current.channels.map(({ id }) => id)).toEqual(["city", "sea", "town"]);
      await act(async () => {
        answer([{ id: "towns", name: "Towns", channels: [{ id: "town" }, { id: "city" }] }]);
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(result.current.channels.map(({ id }) => id)).toEqual(["city", "sea", "town"]);
    } finally { vi.useRealTimers(); }
  });

  it("keeps the rows in place when the subscribers change during the visit", async () => {
    listOptions.mockResolvedValue([]);
    const { result, rerender } = board();
    await waitFor(() => expect(result.current.loading).toBeFalsy());
    expect(result.current.channels.map(({ id }) => id)).toEqual(["city", "sea", "town"]);
    owned.channels = [...CHANNELS.map((channel) => (channel.id === "town" ? { ...channel, currentSubscribersCount: 90 } : channel)),
      { id: "new", title: "New", currentSubscribersCount: 500 }];
    rerender();
    expect(result.current.channels.map(({ id }) => id)).toEqual(["city", "sea", "town", "new"]);
    expect(result.current.channels[2].currentSubscribersCount).toBe(90);
  });

  it("takes the order from the hook the publications summary uses", () => {
    const shared = vi.mocked(useChannelOrder);
    const real = shared.getMockImplementation()!;
    shared.mockImplementation(((channels: Array<{ id: string }>) => ({ channels: [...channels].reverse(), settling: false })) as typeof useChannelOrder);
    try {
      listOptions.mockResolvedValue([]);
      expect(board().result.current.channels.map(({ id }) => id)).toEqual(["town", "sea", "city"]);
    } finally { shared.mockImplementation(real); }
  });

  it("moves to the next slot's time by one timer, with no repeated work in between", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-22T09:59:00Z"));
      listOptions.mockReturnValue(new Promise(() => {}));
      const slot = (time: string, state = "AVAILABLE") => ({ state, scheduledAt: `2026-12-22T${time}:00.000Z` });
      const data = { placements: [], publications: [], adSlotsByChannel: { city: [slot("11:00"), slot("08:00", "PAST")], sea: [slot("10:00")] } };
      read.mockReturnValue({ data });
      const { result } = board();
      act(() => { vi.advanceTimersByTime(5_000); });
      const reads = read.mock.calls.length;
      act(() => { vi.advanceTimersByTime(54_000); });
      expect(result.current.now.toISOString()).toBe("2026-12-22T09:59:00.000Z");
      expect(vi.getTimerCount()).toBe(1);
      expect(read.mock.calls.length).toBe(reads);
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(result.current.now.getTime()).toBeGreaterThanOrEqual(Date.parse("2026-12-22T10:00:00Z"));
      act(() => { vi.advanceTimersByTime(3_600_000); });
      expect(result.current.now.getTime()).toBeGreaterThanOrEqual(Date.parse("2026-12-22T11:00:00Z"));
      expect(vi.getTimerCount()).toBe(1); // The next local midnight still needs one wake-up.
    } finally { read.mockReturnValue({}); vi.useRealTimers(); }
  });

  it("still opens, ordered by size, when the networks could not be read", async () => {
    listOptions.mockRejectedValue(new Error("offline"));
    const { result } = board();
    await waitFor(() => expect(result.current.loading).toBeFalsy());
    expect(result.current.failed).toBeFalsy();
    expect(result.current.channels.map(({ id }) => id)).toEqual(["city", "sea", "town"]);
  });
});
