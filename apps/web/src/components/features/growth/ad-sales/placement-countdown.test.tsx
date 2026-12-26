import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { SalesTab } from "./ad-sales-sales-tab";
import { PlacementCountdown } from "./placement-countdown";

const rowRender = vi.fn();
vi.mock("./ad-sale-post-metrics", () => ({
  AdSalePostMetrics: () => {
    rowRender();
    return null;
  },
}));

const placement = {
  id: "placement-1",
  managedPostId: "managed-post",
  telegramChannelId: "channel-1",
  scheduledAt: "2026-08-28T11:00:00.000Z",
  publishedAt: "2026-08-28T11:00:00.000Z",
  plannedDeleteAt: "2026-08-28T12:00:05.000Z",
  deletedAt: null,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-28T12:00:00.000Z"));
  rowRender.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("placement countdown ticker", () => {
  it("ticks inside the countdown without re-rendering the deals table", () => {
    const sale = {
      id: "sale-1",
      advertiserName: "Buyer",
      settlementCurrency: "USD",
      totalPaidAmount: "0",
      payments: [],
      placements: [placement],
    } as unknown as TelegramAdSaleListItem;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <SalesTab
            sales={[sale]}
            channels={[]}
            loading={false}
            error={null}
            page={1}
            pageSize={25}
            onPageChange={vi.fn()}
            onPageSizeChange={vi.fn()}
            search=""
            onSearchChange={vi.fn()}
            settings={undefined}
            rates={undefined}
            onOpenSale={vi.fn()}
            onDeleteSale={vi.fn()}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );
    const before = screen.getByText(/Auto-delete in/).textContent;
    const renders = rowRender.mock.calls.length;

    act(() => vi.advanceTimersByTime(2_000));

    expect(screen.getByText(/Auto-delete in/).textContent).not.toBe(before);
    expect(rowRender).toHaveBeenCalledTimes(renders);
  });

  it("stops the timer once nothing is left to count down", () => {
    render(<PlacementCountdown placement={placement as never} />);
    expect(screen.getByText(/Auto-delete in/)).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(6_000));

    expect(screen.getByText("Automatic deletion pending")).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["deleted", { publishedAt: null, deletedAt: "2026-08-28T11:30:00.000Z" }],
    ["failed", { publishedAt: null, managedPost: { status: "FAILED" } }],
    ["unlinked", { publishedAt: null, managedPostId: null }],
    ["overdue", { publishedAt: null }],
  ])("keeps no timer for the frozen text of a %s placement", (_name, patch) => {
    render(<PlacementCountdown placement={{ ...placement, ...patch } as never} />);

    act(() => vi.advanceTimersByTime(1));

    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads the current time again when the deadline moves into the past", () => {
    const view = render(<PlacementCountdown placement={placement as never} />);
    act(() => vi.advanceTimersByTime(6_000));

    view.rerender(
      <PlacementCountdown
        placement={{ ...placement, plannedDeleteAt: "2026-08-28T12:00:03.000Z" } as never}
      />,
    );
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText("Automatic deletion pending")).toBeInTheDocument();

    vi.setSystemTime(new Date("2026-08-28T13:00:00.000Z"));
    view.rerender(
      <PlacementCountdown
        placement={{ ...placement, plannedDeleteAt: "2026-08-28T12:30:00.000Z" } as never}
      />,
    );
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText("Automatic deletion pending")).toBeInTheDocument();
  });

  it.each([
    ["v2", /^Удалится через/, "Ждёт удаления"],
    ["classic", /^Auto-delete in/, "Automatic deletion pending"],
  ] as const)("speaks the language of the %s design when the interface is Russian", (design, running, over) => {
    render(
      <AppearanceProvider initialAppearance={{ design, theme: "light" }}>
        <I18nProvider initialLocale="ru">
          <PlacementCountdown placement={placement as never} />
        </I18nProvider>
      </AppearanceProvider>,
    );
    expect(screen.getByText(running)).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(6_000));

    expect(screen.getByText(over)).toBeInTheDocument();
  });
});
