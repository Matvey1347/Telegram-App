import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { PublicationPlanCalendarPage } from "./publication-plan-calendar-page";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/layout/page-tab-head", () => ({ PageTabHead: () => null }));
vi.mock("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor", () => ({
  PublicationCalendarEventEditor: () => null,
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
  it("prefetches the previous and next period once the visible one loads", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mount(client);
    await waitFor(() => expect(calendarMock).toHaveBeenCalledTimes(3));
    const froms = new Set(calendarMock.mock.calls.map(([, params]) => params.from));
    expect(froms.size).toBe(3);
    client.clear();
  });

  it("renders a revisit from cache without the loader or a new request", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    const first = mount(client);
    await waitFor(() => expect(calendarMock).toHaveBeenCalledTimes(3));
    first.unmount();
    calendarMock.mockClear();
    mount(client);
    expect(screen.queryByText("Loading publication occupancy…")).toBeNull();
    expect(calendarMock).not.toHaveBeenCalled();
    client.clear();
  });

  it("refresh drops cached ranges, shows the loader and refetches", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    mount(client);
    await waitFor(() => expect(calendarMock).toHaveBeenCalledTimes(3));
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
