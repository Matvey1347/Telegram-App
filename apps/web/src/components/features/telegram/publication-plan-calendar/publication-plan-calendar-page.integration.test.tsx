import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { PublicationPlanCalendarPage } from "./publication-plan-calendar-page";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/layout/page-tab-head", () => ({
  PageTabHead: () => null,
}));
vi.mock("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor", () => ({
  PublicationCalendarEventEditor: () => null,
}));
vi.mock("@/hooks/use-workspace-timezone", () => ({
  useWorkspaceTimezone: () => "UTC",
}));
vi.mock("@/lib/api", () => ({
  telegramPublicationSchedulesApi: {
    list: vi.fn(),
    calendar: vi.fn(),
  },
}));

const listMock = vi.mocked(telegramPublicationSchedulesApi.list);
const calendarMock = vi.mocked(telegramPublicationSchedulesApi.calendar);

beforeEach(() => {
  listMock.mockReset();
  calendarMock.mockReset();
});

describe("PublicationPlanCalendarPage loading", () => {
  it("requests default calendar occupancy while the schedule list is still pending", async () => {
    let resolveSchedules!: (schedules: Awaited<ReturnType<typeof listMock>>) => void;
    let resolveCalendar!: (
      calendar: Awaited<ReturnType<typeof calendarMock>>,
    ) => void;
    let scheduleListResolved = false;
    listMock.mockReturnValue(
      new Promise((resolve) => {
        resolveSchedules = (schedules) => {
          scheduleListResolved = true;
          resolve(schedules);
        };
      }),
    );
    calendarMock.mockReturnValue(
      new Promise((resolve) => {
        resolveCalendar = resolve;
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <PublicationPlanCalendarPage />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(calendarMock).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ from: expect.any(String), to: expect.any(String) }),
      ),
    );
    expect(scheduleListResolved).toBe(false);

    resolveSchedules([]);
    resolveCalendar({
      scheduleId: null,
      channelIds: [],
      occurrencesByChannel: {},
      events: [],
    });
    unmount();
    client.clear();
  });
});

describe("PublicationPlanCalendarPage slot events", () => {
  const date = new Date().toISOString().slice(0, 10);
  const scheduledAt = `${date}T18:10:00.000Z`;
  const ad = (id: string, channelId: string, title: string) => ({
    id,
    channelId,
    scheduledAt,
    title,
    kind: "AD" as const,
    slotId: "slot-1810",
  });

  async function renderWith(events: Awaited<ReturnType<typeof calendarMock>>["events"]) {
    listMock.mockResolvedValue([
      { id: "plan-1", isDefault: true, assignedChannelsCount: 2, name: "Plan" },
    ] as Awaited<ReturnType<typeof listMock>>);
    calendarMock.mockResolvedValue({
      scheduleId: "plan-1",
      channelIds: ["channel-a", "channel-b"],
      occurrencesByChannel: {
        "channel-a": [
          { slotId: "slot-1810", scheduledAt, title: "Ad", kind: "AD", time: "18:10", timezone: "UTC", state: "AVAILABLE" },
        ],
      },
      events,
    } as unknown as Awaited<ReturnType<typeof calendarMock>>);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PublicationPlanCalendarPage />
      </QueryClientProvider>,
    );
  }

  it("shows known deal totals on both kinds of ad tile and omits missing totals", async () => {
    await renderWith([
      {
        ...ad("booked", "channel-a", "Booked ad"),
        dealAmount: { amount: "125", currency: "PLN" },
      },
      {
        ...ad("zero", "channel-b", "Zero-priced ad"),
        scheduledAt: `${date}T19:10:00.000Z`,
        slotId: null,
        dealAmount: { amount: "0", currency: "PLN" },
      },
      {
        ...ad("unknown", "channel-b", "Unpriced ad"),
        scheduledAt: `${date}T20:10:00.000Z`,
        slotId: null,
      },
    ]);

    expect(within(await screen.findByRole("button", { name: /Booked ad/ })).getByText("125 PLN")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: /Zero-priced ad/ })).getByText("0 PLN")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Unpriced ad/ }).textContent).not.toMatch(/\d+ PLN/);
    expect(calendarMock).toHaveBeenCalledTimes(1);
  });

  it("marks test-channel tiles in the calendar grid", async () => {
    await renderWith([
      { ...ad("test-ad", "channel-a", "Test channel ad"), channelIsTest: true },
      {
        ...ad("live-vp", "channel-b", "Live channel VP"),
        scheduledAt: `${date}T19:10:00.000Z`,
        kind: "VP",
        slotId: null,
        channelIsTest: false,
      },
    ]);

    const testTile = await screen.findByRole("button", { name: /Test channel ad/ });
    const liveTile = await screen.findByRole("button", { name: /Live channel VP/ });

    expect(within(testTile).getByText("Test")).toBeTruthy();
    expect(within(liveTile).queryByText("Test")).toBeNull();
  });

  it("marks individual publications in a slot shared by test and live channels", async () => {
    await renderWith([
      { ...ad("test", "channel-a", "Test channel ad"), channelIsTest: true },
      { ...ad("live", "channel-b", "Live channel ad"), channelIsTest: false },
    ]);

    const slot = await screen.findByRole("button", { name: /18:10/ });
    expect(within(slot).queryByText("Test")).toBeNull();
    fireEvent.click(slot);

    const testAd = await screen.findByRole("button", { name: /Test channel ad/ });
    const liveAd = await screen.findByRole("button", { name: /Live channel ad/ });
    expect(within(testAd).getByText("Test")).toBeTruthy();
    expect(within(liveAd).queryByText("Test")).toBeNull();
  });

  it("lists both ads of different channels in the slot modal without a conflict", async () => {
    await renderWith([ad("a", "channel-a", "Only channel A"), ad("b", "channel-b", "All except A")]);
    fireEvent.click(await screen.findByRole("button", { name: /18:10/ }));
    expect(await screen.findByText("Publications in this slot")).toBeTruthy();
    expect(screen.getAllByText("Only channel A").length).toBeGreaterThan(0);
    expect(screen.getAllByText("All except A").length).toBeGreaterThan(0);
  });

  it("keeps the other channel's ad openable when a same-channel conflict exists", async () => {
    await renderWith([
      ad("a1", "channel-a", "First A"),
      ad("a2", "channel-a", "Second A"),
      ad("b", "channel-b", "Channel B"),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: /18:10/ }));
    expect(await screen.findByText("Slot conflict")).toBeTruthy();
    expect(screen.getAllByText("Channel B").length).toBeGreaterThan(0);
  });
});
