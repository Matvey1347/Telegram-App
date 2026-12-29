import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { useDashboardCalendar } from "./use-dashboard-calendar";

vi.mock("@/lib/api", () => ({ telegramPublicationSchedulesApi: { dashboardCalendar: vi.fn() } }));

const range = { from: "2026-12-22T00:00:00.000Z", to: "2026-12-27T00:00:00.000Z" };
const read = vi.mocked(telegramPublicationSchedulesApi.dashboardCalendar);
const ids = (count: number) => Array.from({ length: count }, (_, index) => `c${index}`);
const calendar = (count: number) => renderHook(() => useDashboardCalendar("w1", ids(count), range), {
  wrapper: ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
  ),
}).result;

beforeEach(() => {
  read.mockReset().mockImplementation(async (batch) => {
    // The API's own limit.
    if (batch.length > 100) throw new Error("Supply between 1 and 100 channel IDs");
    return {
      adSlotsByChannel: Object.fromEntries(batch.map((id) => [id, []])),
      publications: batch.map((id) => ({ id: `post-${id}` })), placements: batch.map((id) => ({ id: `ad-${id}` })),
      carriedTops: batch.map((id) => ({ channelId: id, until: range.from })),
      advertisedChannels: [{ title: `advertised-${batch[0]}`, photoUrl: "photo", placementIds: [`ad-${batch[0]}`] }],
    } as never;
  });
});

it("reads more than 100 channels in parts and joins them without gaps or repeats", async () => {
  const result = calendar(120);
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(Object.keys(result.current.data!.adSlotsByChannel)).toEqual(ids(120));
  expect(result.current.data!.publications.map(({ id }) => id)).toEqual(ids(120).map((id) => `post-${id}`));
  expect(result.current.data!.placements.map(({ id }) => id)).toEqual(ids(120).map((id) => `ad-${id}`));
  expect(result.current.data!.carriedTops.map(({ channelId }) => channelId)).toEqual(ids(120));
  expect(result.current.data!.advertisedChannels?.map(({ title }) => title)).toEqual(["advertised-c0", "advertised-c50", "advertised-c100"]);
});

it("reads the whole board in one request up to the API limit", async () => {
  const result = calendar(100);
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(read).toHaveBeenCalledOnce();
});

it("splits only when one read would not fit the API row limit", async () => {
  read.mockRejectedValueOnce({ response: { status: 400 } });
  const result = calendar(80);
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(read.mock.calls.map(([batch]) => batch.length)).toEqual([80, 50, 30]);
  expect(result.current.data!.placements).toHaveLength(80);
});

it("fails as a whole when one part fails, instead of showing those channels as free", async () => {
  read.mockRejectedValueOnce(new Error("offline"));
  const result = calendar(120);
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(result.current.data).toBeUndefined();
});

it("shows the signed-in user's saved calendar while checking it again", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const saved = { adSlotsByChannel: { c0: [] }, publications: [], placements: [], carriedTops: [] };
  client.setQueryData(["telegram-publication-schedules", "calendar", "dashboard", "w1", ["c0"], range, "user-1"], saved);
  read.mockImplementation(() => new Promise(() => {}));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const first = renderHook(() => useDashboardCalendar("w1", ["c0"], range, "user-1"), { wrapper });
  expect(first.result.current.data).toEqual(saved);
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  const other = renderHook(() => useDashboardCalendar("w1", ["c0"], range, "user-2"), { wrapper });
  expect(other.result.current.data).toBeUndefined();
  first.unmount(); other.unmount(); client.clear();
});
