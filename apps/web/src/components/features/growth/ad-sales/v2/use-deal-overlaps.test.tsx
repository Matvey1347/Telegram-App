import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import type { PlacementDraft } from "../ad-sales-sale-detail-editors";
import { useDealOverlaps } from "./use-deal-overlaps";

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w" } }) }));
vi.mock("@/lib/features/workspace/workspace-can", () => ({ workspaceCan: () => true }));

const placement = (id: string, scheduledAt: string, extra = {}) => ({ id, telegramChannelId: "c", scheduledAt, timezone: "UTC", status: "RESERVED",
  telegramAdProductId: "day", topDurationMinutesSnapshot: 60, ...extra });
const draftOf = (item: ReturnType<typeof placement>, extra = {}) => ({ id: item.id, date: item.scheduledAt.slice(0, 10), time: item.scheduledAt.slice(11, 16),
  timezone: "UTC", telegramAdProductId: "day", topDurationMinutes: item.topDurationMinutesSnapshot, ...extra }) as PlacementDraft;
const overlaps = (placements: ReturnType<typeof placement>[], drafts = placements.map((item) => draftOf(item))) => {
  const sale = { id: "sale", placements } as unknown as TelegramAdSale, client = new QueryClient();
  return renderHook(() => useDealOverlaps(sale, drafts, {}), { wrapper: ({ children }: { children: ReactNode }) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider> }).result;
};
let calendar: MockInstance<typeof telegramPublicationSchedulesApi.dashboardCalendar>;
beforeEach(() => { calendar = vi.spyOn(telegramPublicationSchedulesApi, "dashboardCalendar").mockResolvedValue({ placements: [], publications: [] } as never); });

describe("overlaps of a deal's placements", () => {
  it("warns about two placements of the same deal in one channel", () => {
    const result = overlaps([placement("a", "2030-03-01T10:00:00.000Z"), placement("b", "2030-03-01T10:30:00.000Z"), placement("off", "2030-03-01T10:00:00.000Z", { status: "CANCELLED" }),
      placement("other", "2030-03-01T10:00:00.000Z", { telegramChannelId: "x" })]);
    expect([...result.current.keys()]).toEqual(["a", "b"]);
    expect(result.current.get("a")).toMatchObject({ own: true, at: Date.parse("2030-03-01T10:30:00.000Z") });
  });

  it("follows the typed time and a removed format", () => {
    const pair = [placement("a", "2030-03-01T10:00:00.000Z"), placement("b", "2030-03-01T10:30:00.000Z")];
    expect(overlaps(pair, [draftOf(pair[0]), draftOf(pair[1], { time: "11:00" })]).current.size).toBe(0);
    // Without a format nothing stays on top after the publication.
    expect(overlaps(pair, [draftOf(pair[0], { telegramAdProductId: "" }), draftOf(pair[1])]).current.size).toBe(0);
  });

  it("follows the time on top typed for the deal: a post 1 h 10 min after an ad sold for one hour is no overlap", () => {
    const pair = [placement("a", "2030-03-01T10:00:00.000Z", { topDurationMinutesSnapshot: 120 }), placement("b", "2030-03-01T11:10:00.000Z")];
    expect(overlaps(pair).current.get("b")).toMatchObject({ own: true });
    expect(overlaps(pair, [draftOf(pair[0], { topDurationMinutes: 60 }), draftOf(pair[1])]).current.size).toBe(0);
    expect(overlaps(pair, [draftOf(pair[0], { topDurationMinutes: 180 }), draftOf(pair[1])]).current.has("b")).toBe(true);
  });

  it("checks dates further apart than one calendar read", async () => {
    calendar.mockImplementation(async (_ids, range) => ({ publications: [], placements: Date.parse(range.from) > Date.parse("2030-05-01")
      ? [{ id: "x", adSaleId: "b", channelId: "c", title: "Other deal", scheduledAt: "2030-06-15T10:10:00.000Z", publishedAt: null, deletedAt: null, topMinutes: 60 }] : [] }) as never);
    const result = overlaps([placement("near", "2030-03-01T10:00:00.000Z"), placement("far", "2030-06-15T10:00:00.000Z")]);
    await waitFor(() => expect(result.current.get("far")?.title).toBe("Other deal"));
    expect(result.current.has("near")).toBe(false);
    expect(calendar).toHaveBeenCalledTimes(2);
    for (const [, range] of calendar.mock.calls) expect(Date.parse(range.to) - Date.parse(range.from)).toBeLessThanOrEqual(62 * 86_400_000);
  });

  const longTops = (...tops: Array<[channelId: string, adSaleId: string, until: string]>) => calendar.mockImplementation(async (_ids, range) => ({ placements: [], publications: [],
    carriedTops: tops.filter(([, , until]) => Date.parse(until) > Date.parse(range.from)).map(([channelId, adSaleId, until]) => ({ channelId, adSaleId, until })) }) as never);

  it("counts an ad that went out three days ago with four days on top, until its time ends", async () => {
    longTops(["c", "other", "2030-03-02T09:00:00.000Z"]);
    const result = overlaps([placement("a", "2030-03-01T10:00:00.000Z"), placement("after", "2030-03-02T09:00:00.000Z"),
      placement("x", "2030-03-01T10:00:00.000Z", { telegramChannelId: "x" }), placement("later", "2030-06-15T10:00:00.000Z")]);
    await waitFor(() => expect(result.current.get("a")).toMatchObject({ carried: true, until: Date.parse("2030-03-02T09:00:00.000Z") }));
    expect([...result.current.keys()]).toEqual(["a"]);
  });

  it("compares the deal's own long top by its typed time", async () => {
    longTops(["c", "sale", "2030-03-02T09:00:00.000Z"], ["x", "other", "2030-03-02T08:00:00.000Z"]);
    const deal = [placement("long", "2030-02-26T09:00:00.000Z", { topDurationMinutesSnapshot: 4 * 1440 }), placement("b", "2030-03-01T10:00:00.000Z"),
      placement("x", "2030-03-01T10:00:00.000Z", { telegramChannelId: "x" })];
    expect(overlaps(deal).current.get("b")).toMatchObject({ own: true });
    const moved = overlaps(deal, [draftOf(deal[0], { date: "2030-03-10" }), draftOf(deal[1]), draftOf(deal[2])]);
    await waitFor(() => expect(moved.current.get("x")).toMatchObject({ carried: true }));
    expect(moved.current.has("b")).toBe(false);
  });

  it("still sees another deal's top under the deal's own longer one once that is moved away", async () => {
    // This deal holds the channel until Friday, another one until Thursday.
    longTops(["c", "sale", "2030-03-08T09:00:00.000Z"], ["c", "other", "2030-03-07T09:00:00.000Z"]);
    const deal = [placement("long", "2030-02-26T09:00:00.000Z", { topDurationMinutesSnapshot: 10 * 1440 }), placement("wednesday", "2030-03-06T10:00:00.000Z"),
      placement("friday", "2030-03-07T10:00:00.000Z")];
    const moved = overlaps(deal, [draftOf(deal[0], { date: "2030-03-20" }), draftOf(deal[1]), draftOf(deal[2])]);
    await waitFor(() => expect(moved.current.get("wednesday")).toMatchObject({ carried: true, until: Date.parse("2030-03-07T09:00:00.000Z") }));
    expect(moved.current.has("friday")).toBe(false);
  });
});
