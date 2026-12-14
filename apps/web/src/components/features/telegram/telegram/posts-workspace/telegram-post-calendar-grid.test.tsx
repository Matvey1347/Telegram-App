/** @vitest-environment jsdom */

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { TelegramManagedPostCalendarResult } from "@telegram-system/shared";
import { toLocalDateKey } from "../telegram-posts-calendar-view";
import { TelegramPostCalendarGrid } from "./telegram-post-calendar-grid";

describe("TelegramPostCalendarGrid", () => {
  it.each([true, false])("marks a populated day according to channelIsTest=%s", (channelIsTest) => {
    const day = new Date(2026, 9, 24);
    const dayKey = toLocalDateKey(day);
    const queryClient = new QueryClient();
    const data: TelegramManagedPostCalendarResult = {
      from: day.toISOString(),
      to: day.toISOString(),
      channelIsTest,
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
    const calendarQuery = new QueryObserver<TelegramManagedPostCalendarResult>(queryClient, {
      queryKey: ["test-calendar"],
      initialData: data,
      enabled: false,
    });
    const model = {
      calendarMonth: day,
      locale: "en",
      t: (key: string) => key,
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
    expect(Boolean(within(populated).queryByText("Test"))).toBe(channelIsTest);
    expect(within(empty).queryByText("Test")).toBeNull();
  });
});
