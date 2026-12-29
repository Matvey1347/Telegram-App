import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { I18nProvider } from "@/providers/i18n-provider";
import { EventMarker } from "./publication-calendar-slot-modal";

const russian = { wrapper: ({ children }: { children: ReactNode }) => <I18nProvider initialLocale="ru">{children}</I18nProvider> };

const baseEvent: TelegramPublicationPlanCalendarEvent = {
  id: "placement-1",
  channelId: "channel-1",
  scheduledAt: "2026-10-24T07:10:00.000Z",
  title: "Autumn launch",
  kind: "AD",
  slotId: null,
};

describe("EventMarker test-channel flag", () => {
  it("shows that an unpaid leads deal has no specified amount", () => {
    render(<EventMarker event={{ ...baseEvent, amountUnspecified: true }} />, russian);
    expect(screen.getByText("сумма не указана")).toBeInTheDocument();
  });
  it("shows the native amount with a warning when the historical rate is missing", () => {
    render(<EventMarker event={{ ...baseEvent, dealAmount: {
      amount: "18", currency: "USD", rateUnavailable: true,
    } }} />);
    expect(screen.getByText("Exchange rate unavailable").parentElement).toHaveTextContent("18 USD");
  });

  it("shows the placement's own price on a tile, not the whole deal total", () => {
    render(<EventMarker event={{ ...baseEvent, dealAmount: { amount: "126", currency: "UAH" },
      placementAmount: { amount: "16.89", currency: "UAH" } }} />);
    expect(screen.getByText(/16[.,]89/)).toBeInTheDocument();
    expect(screen.queryByText(/126/)).not.toBeInTheDocument();
  });

  it.each([[1200, "1,2 тыс."], [7000, "7 тыс."], [24000, "24 тыс."], [0, "0 тыс."], [1, "<0,1 тыс."]])(
    "shows observed VP views %i", (views, label) => {
      render(<EventMarker event={{ ...baseEvent, kind: "VP", observedViews: views }} />, russian);
      expect(screen.getByLabelText("Просмотры на момент последней синхронизации")).toHaveTextContent(label);
    },
  );
  it("shows requests and subscribers only once observed", () => {
    const { rerender } = render(<EventMarker event={{ ...baseEvent, kind: "VP" }} />, russian);
    expect(screen.queryByText(/заявок/)).toBeNull();
    expect(screen.queryByText(/подп\./)).toBeNull();
    rerender(<EventMarker event={{ ...baseEvent, kind: "VP", observedRequests: 12, observedSubscribers: 9 }} />);
    expect(screen.getByText("12 заявок")).toBeTruthy();
    expect(screen.getByText("9 подп.")).toBeTruthy();
  });
  it("marks the day of a multi-day VP and stays silent for a one-day VP", () => {
    const { rerender } = render(<EventMarker event={{ ...baseEvent, kind: "VP", crossPromotionDay: { index: 2, count: 3 } }} />);
    expect(screen.getByTestId("vp-day-span")).toHaveTextContent("2/3");
    rerender(<EventMarker event={{ ...baseEvent, kind: "VP", crossPromotionDay: { index: 1, count: 1 } }} />);
    expect(screen.queryByTestId("vp-day-span")).toBeNull();
  });
  it("hides views when no measurement exists", () => {
    render(<EventMarker event={{ ...baseEvent, kind: "VP" }} />);
    expect(screen.queryByLabelText("Latest synced views")).toBeNull();
  });

  it("never shows a Test badge, even for a stale channelIsTest payload", () => {
    render(<EventMarker event={{ ...baseEvent, channelIsTest: true } as typeof baseEvent} />);

    expect(screen.queryByTestId("calendar-test-badge")).toBeNull();
    expect(screen.queryByText("Test")).toBeNull();
    expect(screen.getByText("Ad")).toBeInTheDocument();
  });
});
