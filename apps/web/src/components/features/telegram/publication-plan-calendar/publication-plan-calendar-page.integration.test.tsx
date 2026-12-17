import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { PublicationPlanCalendarPage } from "./publication-plan-calendar-page";
import { FinanceDisplayProvider, useFinanceDisplay } from "@/providers/finance-display-provider";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/layout/page-tab-head", () => ({
  PageTabHead: () => null,
}));
vi.mock("@/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor", () => ({
  PublicationCalendarEventEditor: () => null,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { id: (globalThis as { __ws?: string }).__ws ?? "ws-1" } }),
}));
vi.mock("@/hooks/use-workspace-timezone", () => ({
  useWorkspaceTimezone: () => "UTC",
}));
vi.mock("@/lib/api", () => ({
  currenciesApi: { listLatestRates: vi.fn() },
  telegramPublicationSchedulesApi: {
    list: vi.fn(),
    calendar: vi.fn(),
  },
}));

const listMock = vi.mocked(telegramPublicationSchedulesApi.list);
const calendarMock = vi.mocked(telegramPublicationSchedulesApi.calendar);

function CurrencySwitch() {
  const { setCurrency } = useFinanceDisplay();
  return <button onClick={() => setCurrency("USD")}>Display USD</button>;
}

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

describe("PublicationPlanCalendarPage grid width", () => {
  it("applies the widened min-width class to the rendered grid", async () => {
    listMock.mockResolvedValue([
      { id: "plan-1", isDefault: true, assignedChannelsCount: 1, name: "Plan" },
    ] as Awaited<ReturnType<typeof listMock>>);
    calendarMock.mockResolvedValue({
      scheduleId: "plan-1",
      channelIds: ["channel-a"],
      occurrencesByChannel: {},
      events: [],
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container, unmount } = render(
      <QueryClientProvider client={client}>
        <PublicationPlanCalendarPage />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(container.querySelector(".min-w-\\[790px\\]")).not.toBeNull());
    expect(container.querySelector(".min-w-\\[700px\\]")).toBeNull();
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

  it("requests and shows a new valuation when the header currency changes", async () => {
    const preferenceKey = "finance-display-currency:calendar-user:calendar-workspace";
    localStorage.removeItem(preferenceKey);
    listMock.mockResolvedValue([
      { id: "plan-1", isDefault: true, assignedChannelsCount: 1, name: "Plan" },
    ] as Awaited<ReturnType<typeof listMock>>);
    calendarMock.mockImplementation(async (_schedule, params) => ({
      scheduleId: "plan-1",
      channelIds: ["channel-a"],
      occurrencesByChannel: {},
      events: [{
        ...ad("booked", "channel-a", "Currency switch ad"),
        slotId: null,
        dealAmount: params.displayCurrency === "USD"
          ? { amount: "18", currency: "USD" }
          : { amount: "738", currency: "UAH" },
      }],
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <FinanceDisplayProvider userId="calendar-user" workspaceId="calendar-workspace" primaryCurrency="UAH" canChoose loadRates={false}>
          <CurrencySwitch />
          <PublicationPlanCalendarPage />
        </FinanceDisplayProvider>
      </QueryClientProvider>,
    );
    try {
      expect(await screen.findByText("738 UAH")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Display USD" }));
      expect(await screen.findByText("18 USD")).toBeVisible();
      expect(screen.queryByText("738 UAH")).not.toBeInTheDocument();
      expect([...new Set(calendarMock.mock.calls.map(([, params]) => params.displayCurrency))]).toEqual(["UAH", "USD"]);
    } finally {
      unmount();
      client.clear();
      localStorage.removeItem(preferenceKey);
    }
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
    // Neighbour prefetch is deferred, so only the visible period is requested.
    expect(calendarMock).toHaveBeenCalledTimes(1);
  });

  it("shows no Test marker on tiles even when a stale payload carries channelIsTest", async () => {
    await renderWith([
      { ...ad("test-ad", "channel-a", "Old flagged ad"), channelIsTest: true } as ReturnType<typeof ad>,
      {
        ...ad("live-vp", "channel-b", "Live channel VP"),
        scheduledAt: `${date}T19:10:00.000Z`,
        kind: "VP",
        slotId: null,
      },
    ]);

    const flaggedTile = await screen.findByRole("button", { name: /Old flagged ad/ });
    const liveTile = await screen.findByRole("button", { name: /Live channel VP/ });

    expect(within(flaggedTile).queryByText("Test")).toBeNull();
    expect(within(liveTile).queryByText("Test")).toBeNull();
  });

  it("lists both ads of different channels in the slot modal without a conflict", async () => {
    await renderWith([
      { ...ad("a", "channel-a", "Only channel A"), adSaleId: "sale-x" },
      { ...ad("b", "channel-b", "All except A"), adSaleId: "sale-x" },
    ]);
    fireEvent.click(await screen.findByRole("button", { name: /18:10/ }));
    expect(await screen.findByText("Publications in this slot")).toBeTruthy();
    expect(screen.getAllByText("Only channel A").length).toBeGreaterThan(0);
    expect(screen.getAllByText("All except A").length).toBeGreaterThan(0);
  });

  it("keeps the other channel's ad openable when a same-channel conflict exists", async () => {
    await renderWith([
      { ...ad("a1", "channel-a", "First A"), adSaleId: "sale-x" },
      { ...ad("a2", "channel-a", "Second A"), adSaleId: "sale-x" },
      { ...ad("b", "channel-b", "Channel B"), adSaleId: "sale-x" },
    ]);
    fireEvent.click(await screen.findByRole("button", { name: /18:10/ }));
    expect(await screen.findByText("Slot conflict")).toBeTruthy();
    expect(screen.getAllByText("Channel B").length).toBeGreaterThan(0);
  });

  it("shows 7 placements of one deal as one tile worth the whole deal and lists channels on click", async () => {
    const shares = ["12.01", "8.16", "16.89", "17.96", "35.89", "11.35", "23.74"];
    await renderWith(shares.map((share, index) => ({
      ...ad(`p${index}`, `channel-${index}`, "@Dimaa0022"),
      slotId: null,
      scheduledAt: `${date}T18:30:00.000Z`,
      adSaleId: "sale-1",
      dealAmount: { amount: "126", currency: "UAH" },
      placementAmount: { amount: share, currency: "UAH" },
    })));

    const tiles = await screen.findAllByRole("button", { name: /@Dimaa0022/ });
    expect(tiles).toHaveLength(1);
    expect(within(tiles[0]).getByText("7 кан.")).toBeTruthy();
    expect(within(tiles[0]).getByText("126 UAH")).toBeTruthy();
    fireEvent.click(tiles[0]);
    expect(await screen.findByText("Publications in this slot")).toBeTruthy();
    expect(screen.getByText(/16[.,]89/)).toBeTruthy();
  });

  it("keeps different deals in one slot as separate tiles and names channels in the list", async () => {
    const deal = (id: string, sale: string, channel: string, title: string, share: string) => ({
      ...ad(id, channel, title), adSaleId: sale, channelTitle: `Chan ${id}`,
      dealAmount: { amount: "100", currency: "UAH" }, placementAmount: { amount: share, currency: "UAH" },
    });
    await renderWith([
      deal("a1", "sale-1", "channel-a", "Client One", "60"),
      deal("a2", "sale-1", "channel-b", "Client One", "40"),
      deal("b1", "sale-2", "channel-c", "Client Two", "100"),
    ]);
    expect(await screen.findByRole("button", { name: /Client One/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Client Two/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Client One/ }));
    expect(await screen.findByText("Chan a1")).toBeTruthy();
    expect(screen.getByText("Chan a2")).toBeTruthy();
  });

  it("still flags a same-channel conflict between different deals", async () => {
    await renderWith([
      { ...ad("a", "channel-a", "Deal One"), adSaleId: "sale-1" },
      { ...ad("b", "channel-a", "Deal Two"), adSaleId: "sale-2" },
      { ...ad("c", "channel-b", "Deal Three"), adSaleId: "sale-3" },
    ]);
    fireEvent.click(await screen.findByRole("button", { name: /Deal One/ }));
    expect(await screen.findByText("Slot conflict")).toBeTruthy();
    expect(screen.getAllByText("Deal Two").length).toBeGreaterThan(0);
  });
});
