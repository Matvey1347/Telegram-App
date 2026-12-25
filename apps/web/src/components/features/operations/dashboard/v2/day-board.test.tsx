import type { DashboardAdPlacement, TelegramPublicationSlotOccurrence } from "@telegram-system/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateWindowHost } from "@/components/layout/v2/create-window-host";
import { DayBoard } from "./day-board";
import { calendarItems, shortFormat } from "./day-calendar-model";
import type { DayCalendar } from "./use-day-calendar";

vi.mock("@/components/layout/v2/create-windows", () => ({
  CreateWindows: ({ kind, slot }: { kind: string; slot: { channelId: string; at: string } | null }) =>
    <div role="dialog" aria-label={`window ${kind}`}>{slot?.channelId} {slot?.at}</div>,
}));
const access = vi.hoisted(() => ({ isOwner: true, permissionKeys: [] as string[] }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access } }) }));
vi.mock("@/providers/i18n-provider", () => ({ useOptionalI18n: () => null, useI18n: () => ({ t: (key: string) => key }) }));

const at = (time: string, day = 22) => `2026-12-${day}T${time}:00.000Z`;
const slot = (time: string, state: TelegramPublicationSlotOccurrence["state"] = "AVAILABLE", day = 22): TelegramPublicationSlotOccurrence =>
  ({ slotId: time, scheduledAt: at(time, day), title: "", kind: "AD", time, timezone: "UTC", state });
const ad = (over: Partial<DashboardAdPlacement> = {}): DashboardAdPlacement => ({
  id: "ad-1", channelId: "city", adSaleId: "sale-1", title: "Anna Kim", scheduledAt: at("10:00"), publishedAt: at("10:04"),
  topMinutes: 60, feedHours: 24, permanent: false, plannedDeleteAt: null, deletedAt: null,
  actualTopMinutes: 30, projectedTopMinutes: null, violation: true, reason: "TOP_SHORT", paid: true, hasPost: true, ...over,
});
const post = (id: string, time: string, kind: "CONTENT" | "VP" = "CONTENT") =>
  ({ id, channelId: "city", title: id, kind, status: "SCHEDULED" as const, at: at(time), managedPostId: id });

function show(over: Partial<DayCalendar> = {}, placements = [ad()], publications = [post("morning", "10:34"), post("swap", "15:00", "VP")], shell = false) {
  const onOpenSale = vi.fn();
  render(<DayBoard onOpenSale={onOpenSale} calendar={{
    now: new Date(at("11:20")), timezone: "UTC", days: ["2026-12-22", "2026-12-23"], channels: [{ id: "city", title: "City" }], postableChannels: [{ id: "city" }],
    items: calendarItems({ placements, publications }),
    slots: { city: [slot("08:00", "PAST"), slot("10:00", "OCCUPIED"), slot("12:00"), slot("18:30"), slot("09:00", "AVAILABLE", 23)] },
    ...over,
  } as unknown as DayCalendar} />, shell ? { wrapper: ({ children }) => <CreateWindowHost pathname="/">{children}</CreateWindowHost> } : undefined);
  return onOpenSale;
}
const columns = () => screen.getAllByText(/^\d\d:\d\d$/, { selector: "span" }).map((node) => node.textContent);

beforeEach(() => Object.assign(access, { isOwner: true, permissionKeys: [] }));

describe("day board", () => {
  it("starts with ad slots only and shows every publication of the day on a tap", () => {
    show();
    expect(columns()).toEqual(["08:00", "10:00", "12:00", "15:00", "18:30"]);
    expect(screen.getByRole("heading", { name: "Free: 2 slots" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /morning/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All slots" }));
    expect(columns()).toEqual(["08:00", "10:00", "12:00", "15:00", "18:00"]);
    expect(screen.getByRole("link", { name: "City, 10:34, post morning" })).toHaveAttribute("href", "/telegram-posts/city/editor?postId=morning");
    expect(screen.getByRole("heading", { name: "Free: 2 slots" })).toBeInTheDocument();
  });

  it("marks a broken format, keeps the ad in the slot it was sold for and opens its deal", () => {
    const onOpenSale = show();
    const cell = screen.getByRole("button", { name: "City, 10:04, Ad Anna Kim, 1/24, on top 30 min instead of 1 h, paid" });
    expect(cell).toHaveAttribute("data-bad", "true");
    expect(cell).toHaveTextContent("AK1/24→30m");
    fireEvent.click(cell);
    expect(onOpenSale).toHaveBeenCalledWith("sale-1");
  });

  it("never shows an unknown time on top as fine", () => {
    for (const over of [{ reason: "UNSYNCED" }, { reason: "NO_NEXT_POST", actualTopMinutes: null }] as const)
      expect(shortFormat(ad({ violation: null, ...over }), false)).toEqual(["1/24", "→?"]);
    show({}, [ad({ violation: null, reason: "UNSYNCED", paid: false, hasPost: false })]);
    const cell = screen.getByRole("button", { name: /time on top unknown: no fresh data.*unpaid, no post yet/ });
    expect(cell).toHaveTextContent("→?");
    expect(within(cell).getByText("→?")).toHaveAttribute("data-check", "unknown");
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

  it("opens the sale of a free slot over the main page, with its channel and time, and keeps the post a page", async () => {
    window.history.replaceState(null, "", "/new");
    show({}, undefined, undefined, true);
    fireEvent.click(screen.getByRole("button", { name: "City, 18:30: free" }));
    const sheet = screen.getByRole("dialog", { name: "today, 18:30" });
    expect(within(sheet).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      expect.stringMatching(/create-new=mutual-promotion&create-channel=city/),
      expect.stringMatching(/create-new=own-channels&create-channel=city/),
      expect.stringMatching(/^\/telegram-posts\/city\/editor\?create-channel=city/),
    ]);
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

  it("shows every channel at once, folds only a very long list, and changes the day", () => {
    const many = (length: number) => ({ channels: Array.from({ length }, (_, index) => ({ id: index ? `c${index}` : "city", title: `Channel ${index}` })) as never });
    const shown = () => screen.getAllByRole("link", { name: /^Channel \d+$/ }).length;
    show(many(20));
    expect(shown()).toBe(20);
    expect(screen.queryByRole("button", { name: /Show all channels/ })).toBeNull();
    cleanup();
    show(many(21));
    expect(shown()).toBe(20);
    fireEvent.click(screen.getByRole("button", { name: "Show all channels: 21" }));
    expect(shown()).toBe(21);
    fireEvent.click(screen.getByRole("button", { name: "Wed 23" }));
    expect(columns()).toEqual(["09:00"]);
  });
});
