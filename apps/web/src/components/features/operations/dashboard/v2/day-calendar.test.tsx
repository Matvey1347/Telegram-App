import type { DashboardAdPlacement, DashboardPublication } from "@telegram-system/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { boardDays, boardRange, calendarItems, chosenFormat, formatCheck } from "./day-calendar-model";
import { DaySchedule } from "./day-schedule";
import type { DayCalendar } from "./use-day-calendar";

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

describe("today's schedule", () => {
  const show = (placements: DashboardAdPlacement[], publications: DashboardPublication[] = []) => {
    const onOpenSale = vi.fn();
    render(<DaySchedule onOpenSale={onOpenSale} calendar={{
      timezone: "UTC", days: ["2026-12-22", "2026-12-23"], channels: [{ id: "city", title: "City" }],
      items: calendarItems({ placements, publications }),
    } as unknown as DayCalendar} />);
    return onOpenSale;
  };

  it("opens the deal from an ad and the post from a publication, and leaves tomorrow out", () => {
    const onOpenSale = show(
      [ad({ actualTopMinutes: 30, violation: true, reason: "TOP_SHORT", paid: false, hasPost: false })],
      [publication({}), publication({ id: "next", title: "Tomorrow", at: "2026-12-23T09:00:00.000Z" })],
    );
    const row = screen.getByRole("button", { name: /08:00.*Anna Kim.*City · 1\/24.*on top 30 min instead of 1 h.*no post yet.*unpaid/ });
    expect(screen.getByText("on top 30 min instead of 1 h")).toHaveAttribute("data-check", "bad");
    fireEvent.click(row);
    expect(onOpenSale).toHaveBeenCalledWith("sale-1");
    expect(screen.getByRole("link", { name: /Morning/ })).toHaveAttribute("href", expect.stringContaining("post-1"));
    expect(screen.queryByText(/Tomorrow/)).not.toBeInTheDocument();
  });

  it("does not offer a hidden deal or a post this app does not manage", () => {
    show([ad({ title: "", paid: null, reason: "UNSYNCED" })], [publication({ managedPostId: null })]);
    expect(screen.getByText("time on top unknown: no fresh data")).toHaveAttribute("data-check", "unknown");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
