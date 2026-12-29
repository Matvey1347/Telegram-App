/** @vitest-environment jsdom */

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { TelegramManagedPostCalendarResult } from "@telegram-system/shared";
import { toLocalDateKey } from "../telegram-posts-calendar-view";
import { TelegramPostCalendarGrid } from "./telegram-post-calendar-grid";

describe("TelegramPostCalendarGrid", () => {
  it.each([true, false])("shows no Test marker even for a stale channelIsTest=%s response", (channelIsTest) => {
    const day = new Date(2026, 9, 24);
    const dayKey = toLocalDateKey(day);
    const queryClient = new QueryClient();
    const data: TelegramManagedPostCalendarResult = {
      from: day.toISOString(),
      to: day.toISOString(),
      items: [{
        id: "published-post",
        telegramChannelId: "channel",
        title: "Published post",
        status: "PUBLISHED",
        publishedAt: day.toISOString(),
        origin: "SYSTEM",
        telegramRemoteStatus: "PUBLISHED",
        telegramMessageUrls: [],
        telegramIdVerificationStatus: "UNVERIFIED",
        telegramLinkSource: "AUTO",
        hasMedia: false,
        assignedMember: { id: "member", workspaceId: "workspace", name: "Member" },
      }],
      summary: { scheduledInRange: 0, publishedInRange: 1, futureScheduledTotal: 0, lastScheduledAt: null },
    };
    const response = { ...data, channelIsTest } as TelegramManagedPostCalendarResult;
    const calendarQuery = new QueryObserver<TelegramManagedPostCalendarResult>(queryClient, {
      queryKey: ["test-calendar"],
      initialData: response,
      enabled: false,
    });
    const model = {
      calendarMonth: day,
      locale: "en",
      t: (key: string, values?: { date?: string }) => {
        if (key === "telegram.posts.calendar.scheduledThrough") {
          return `Запланировано до ${values?.date ?? ""}`;
        }
        if (key === "telegram.posts.calendar.noScheduled") {
          return "Нет запланированных публикаций";
        }
        return key;
      },
      calendarData: calendarQuery.getCurrentResult(),
      setCalendarMonth: vi.fn(),
      setSelectedCalendarDate: vi.fn(),
      queryClient,
      channelId: "channel",
      setShowAdSalesOverlay: vi.fn(),
      showAdSalesOverlay: false,
      calendarDays: [day, new Date(2026, 9, 25)],
      calendarItemsByDay: new Map([[dayKey, data.items]]),
      adCalendarItemsByDay: new Map(),
      selectedCalendarDate: dayKey,
    } satisfies Parameters<typeof TelegramPostCalendarGrid>[0]["model"];

    render(<TelegramPostCalendarGrid model={model} />);

    const populated = screen.getByRole("button", { name: /24 .*publishedShort/ });
    const empty = screen.getByRole("button", { name: "25" });
    expect(within(populated).queryByText("Test")).toBeNull();
    expect(within(empty).queryByText("Test")).toBeNull();
    expect(screen.getByText("Нет запланированных публикаций")).toBeInTheDocument();
    expect(screen.queryByText("Запланировано до Нет запланированных публикаций")).toBeNull();
    for (const name of ["common.previousMonth", "common.nextMonth"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });
});
