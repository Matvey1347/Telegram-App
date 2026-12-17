import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import {
  PublicationPlanCalendarPage,
  shiftCalendarCursor,
} from "./publication-plan-calendar-page";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/layout/page-tab-head", () => ({ PageTabHead: () => null }));
vi.mock("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor", () => ({
  PublicationCalendarEventEditor: () => null,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { id: (globalThis as { __ws?: string }).__ws ?? "ws-1" } }),
}));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "UTC" }));
vi.mock("@/lib/api", () => ({
  currenciesApi: { listLatestRates: vi.fn() },
  telegramPublicationSchedulesApi: { list: vi.fn(), calendar: vi.fn() },
}));

const listMock = vi.mocked(telegramPublicationSchedulesApi.list);
const calendarMock = vi.mocked(telegramPublicationSchedulesApi.calendar);
const empty = {
  scheduleId: "plan-1",
  channelIds: [],
  occurrencesByChannel: {},
  events: [],
} as unknown as Awaited<ReturnType<typeof calendarMock>>;

function mount(client: QueryClient) {
  return render(
    <QueryClientProvider client={client}>
      <PublicationPlanCalendarPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  listMock.mockReset().mockResolvedValue([
    { id: "plan-1", isDefault: true, assignedChannelsCount: 1, name: "Plan" },
  ] as Awaited<ReturnType<typeof listMock>>);
  calendarMock.mockReset().mockResolvedValue(empty);
});

describe("PublicationPlanCalendarPage cache", () => {
  it("does not prefetch neighbours during the cold first render", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mount(client);
    await waitFor(() => expect(calendarMock).toHaveBeenCalledTimes(1));
    expect(calendarMock).toHaveBeenCalledTimes(1);
    client.clear();
  });

  it("pages by calendar months across 31/30/29/28-day boundaries", () => {
    const m = (y: number, mo: number, d: number) => new Date(y, mo, d, 12);
    expect(shiftCalendarCursor("month", m(2026, 2, 31), -1).getMonth()).toBe(1);
    expect(shiftCalendarCursor("month", m(2026, 0, 31), 1).getMonth()).toBe(1);
    expect(shiftCalendarCursor("month", m(2026, 2, 31), 1).getMonth()).toBe(3);
    expect(shiftCalendarCursor("month", m(2026, 4, 31), 1).getMonth()).toBe(5);
    expect(shiftCalendarCursor("month", m(2028, 1, 29), 1).getMonth()).toBe(2);
    expect(shiftCalendarCursor("month", m(2026, 2, 1), -1).getMonth()).toBe(1);
    expect(shiftCalendarCursor("week", m(2026, 2, 31), -1).getDate()).toBe(24);
  });

  it("prefetches the previous and next period once the visible one loads", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mount(client);
    await waitFor(() => expect(calendarMock).toHaveBeenCalledTimes(3), { timeout: 4000 });
    const froms = new Set(calendarMock.mock.calls.map(([, params]) => params.from));
    expect(froms.size).toBe(3);
    client.clear();
  });

  it("renders a revisit from cache without the loader or a new request", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    const first = mount(client);
    await waitFor(() => expect(calendarMock).toHaveBeenCalledTimes(3), { timeout: 4000 });
    first.unmount();
    calendarMock.mockClear();
    mount(client);
    expect(screen.queryByText("Loading publication occupancy…")).toBeNull();
    expect(calendarMock).not.toHaveBeenCalled();
    client.clear();
  });

  it("never shows another workspace's cached calendar after a switch", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    const g = globalThis as { __ws?: string };
    g.__ws = "ws-a";
    calendarMock.mockResolvedValue({
      ...empty,
      events: [{ id: "a1", channelId: "c", scheduledAt: new Date().toISOString(), title: "Workspace A ad", kind: "AD", slotId: null }],
    } as unknown as typeof empty);
    const first = mount(client);
    expect(await screen.findByText(/Workspace A ad/, undefined, { timeout: 3000 })).toBeTruthy();
    first.unmount();
    g.__ws = "ws-b";
    calendarMock.mockClear();
    calendarMock.mockReturnValue(new Promise(() => undefined));
    mount(client);
    expect(screen.queryByText(/Workspace A ad/)).toBeNull();
    await waitFor(() => expect(calendarMock).toHaveBeenCalled());
    g.__ws = undefined;
    client.clear();
  });

  it("refresh drops cached ranges, shows the loader and refetches", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    mount(client);
    await waitFor(() => expect(calendarMock).toHaveBeenCalledTimes(3), { timeout: 4000 });
    calendarMock.mockClear();
    let release!: (value: typeof empty) => void;
    calendarMock.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh calendar" }));
    expect(await screen.findByText("Loading publication occupancy…")).toBeTruthy();
    expect(calendarMock).toHaveBeenCalled();
    release(empty);
    await waitFor(() =>
      expect(screen.queryByText("Loading publication occupancy…")).toBeNull(),
    );
    client.clear();
  });
});
