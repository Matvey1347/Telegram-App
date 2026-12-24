import type { DashboardAdPlacement, DashboardPublication } from "@telegram-system/shared";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { boardDays, boardRange, calendarItems, chosenFormat, formatCheck } from "./day-calendar-model";
import { useDayCalendar } from "./use-day-calendar";

const read = vi.hoisted(() => vi.fn(() => ({})));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "ws" } }) }));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "UTC" }));
vi.mock("@/lib/features/telegram/use-dashboard-calendar", () => ({ useDashboardCalendar: read }));
vi.mock("@/components/features/growth/ad-sales/use-ad-sales-channels", () => {
  const channels = [{ id: "city", title: "City" }, { id: "lab", title: "Lab", isTest: true }, { id: "sea", title: "Test drive", isTest: false }];
  return { useAdSalesChannels: () => ({ query: {}, channels, saleableChannels: channels }) };
});

const ad = (over: Partial<DashboardAdPlacement> = {}): DashboardAdPlacement => ({
  id: "ad-1", channelId: "city", adSaleId: "sale-1", title: "Anna Kim", scheduledAt: "2026-12-22T08:00:00.000Z",
  publishedAt: null, topMinutes: 60, feedHours: 24, permanent: false, plannedDeleteAt: null, deletedAt: null,
  actualTopMinutes: null, projectedTopMinutes: null, violation: null, reason: null, paid: true, hasPost: true, ...over,
});
const publication = (over: Partial<DashboardPublication>): DashboardPublication => ({
  id: "post-1", channelId: "city", title: "Morning", kind: "CONTENT", status: "SCHEDULED", at: "2026-12-22T09:00:00.000Z", managedPostId: "post-1", ...over,
});

describe("day calendar", () => {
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
    [{ actualTopMinutes: 90, reason: "UNSYNCED" }, "unknown", "время в топе неизвестно: нет свежих данных, в топе 1 ч 30 мин"],
    [{ reason: "NO_NEXT_POST" }, "unknown", "следующего поста ещё нет"],
    [{ topMinutes: null, reason: "NO_FORMAT" }, "unknown", "формат не указан"],
    [{ reason: "UNPUBLISHED" }, "unknown", "не вышла вовремя"],
    [{}, "unknown", "время в топе неизвестно"],
    [{ violation: false }, "unknown", "время в топе неизвестно"],
  ] as const)("says what the ad really gets: %o", (over, state, text) => {
    expect(formatCheck(ad(over), true)).toEqual({ state, text });
  });
});

it("leaves channels marked as test ones out of the board, whatever their name is", () => {
  const { result } = renderHook(() => useDayCalendar());
  expect(result.current.channels.map(({ id }) => id)).toEqual(["city", "sea"]);
  expect(read).toHaveBeenCalledWith("ws", ["city", "sea"], expect.anything());
});
