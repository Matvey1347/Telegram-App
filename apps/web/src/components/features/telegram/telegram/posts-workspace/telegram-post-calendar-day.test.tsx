/** @vitest-environment jsdom */

import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import calendar from "@/i18n/locales/en/telegram/posts/calendar";
import { TelegramPostCalendarDay } from "./telegram-post-calendar-day";

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

type Model = Parameters<typeof TelegramPostCalendarDay>[0]["model"];

it("labels publication transport on the day cards and keeps the editor preview entry point", () => {
  const time = new Date(2026, 9, 24, 17, 10).toISOString();
  const cases = [
    ["Scheduled bot", "SCHEDULED", "BOT", "Bot API"],
    ["Scheduled native", "SCHEDULED", "MTPROTO", "MTProto"],
    ["Published bot", "PUBLISHED", "BOT", "Bot API"],
    ["Published native", "PUBLISHED", "MTPROTO", "MTProto"],
    ["Mixed publication", "PUBLISHED", "MIXED", "Mixed transport"],
    ["Legacy publication", "PUBLISHED", undefined, "Transport unconfirmed"],
    ["Missing native schedule", "FAILED", "MISSING", "Telegram schedule missing"],
    ["Blocked send", "FAILED", "BLOCKED", "Delivery blocked"],
  ] as const;
  const selectedCalendarItems = cases.map(([title, status, deliveryTransport], index) => ({
    id: String(index),
    telegramChannelId: "channel",
    title,
    status,
    deliveryTransport,
    ...(status === "PUBLISHED" ? { publishedAt: time } : { scheduledAt: time }),
    origin: "SYSTEM" as const,
    telegramRemoteStatus: "NONE",
    telegramIdVerificationStatus: "UNVERIFIED" as const,
    telegramLinkSource: "AUTO" as const,
    telegramMessageUrls: [],
    hasMedia: false,
    assignedMember: { id: "member", workspaceId: "workspace", name: "Member" },
  }));
  const post = { id: "6" };
  const model = {
    selectedCalendarDateLabel: "October 24",
    workspaceTimezone: "Europe/Warsaw",
    selectedCalendarItems,
    posts: { data: [post] },
    changePostView: vi.fn(),
    selectPost: vi.fn(),
    onPostSelect: vi.fn(),
    calendarPresetSlotByTime: new Map(),
    t: (key: keyof typeof calendar) => calendar[key] ?? key,
    locale: "en",
    calendarSchedulablePosts: [],
    calendarBatchSelectedPosts: [],
    calendarBatchSelectedPostIds: [],
    calendarPostSearch: "",
    calendarFilteredSchedulablePosts: [],
    availableCalendarScheduleSlots: [],
    calendarBatchPlan: { assignments: [], invalidPostIds: [], duplicatePostIds: [] },
  } as unknown as Model;

  render(<TelegramPostCalendarDay model={model} />);

  for (const [title, , , label] of cases) {
    const card = screen.getByRole("button", { name: new RegExp(title) });
    expect(within(card).getByText(label)).toBeTruthy();
    const localTime = new Date(time).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    expect(within(card).getByText((text) => text.endsWith(localTime))).toBeTruthy();
  }
  fireEvent.click(screen.getByRole("button", { name: /Missing native schedule/ }));
  expect(model.changePostView).toHaveBeenCalledWith("editor");
  expect(model.selectPost).toHaveBeenCalledWith(post);
  expect(model.onPostSelect).toHaveBeenCalledWith("6");
  fireEvent.click(screen.getByRole("button", { name: /Blocked send/ }));
  expect(model.selectPost).toHaveBeenCalledTimes(1);
  expect(model.onPostSelect).toHaveBeenCalledWith("7");
});
