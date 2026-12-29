import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CalendarSlotCard } from "./calendar-slot-card";

describe("CalendarSlotCard", () => {
  it("does not show a zero deal amount for unpaid leads without a count", () => {
    render(<CalendarSlotCard slot={{ id: "s", channelId: "c", date: "2026-01-01", scheduledAt: "2026-01-01T12:00:00Z", timezone: "UTC", source: "cadence", state: "SOLD", tone: "SOLD", blockingReason: null, nextOrganicPostAt: null, productId: null, expectedViews: 0, recommendedPrice: "0", minimumPrice: "0", currency: "EUR", organicPostsCountForDay: 0, adsCountForDay: 1, existingPlacement: { id: "p", saleId: "s", status: "PUBLISHED", dealKind: "LEADS", leadCount: null, agreedPrice: "0", displayAgreedPrice: { amount: "0", currency: "EUR" } } }} agreedPrice="0" />);
    expect(screen.queryByText(/Agreed/)).toBeNull();
    expect(screen.getByText("Amount not specified")).toBeTruthy();
  });
  it.each([
    [undefined, "Agreed 175 USD"],
    [undefined, "Leads"],
    [{ amount: "7000", currency: "UAH" }, "Agreed 7,000грн"],
  ])("renders the agreed price and hides technical slot labels", (displayAgreedPrice, expected) => {
    render(
      <CalendarSlotCard
        slot={{
          id: "slot-1",
          channelId: "channel-1",
          date: "2026-08-04",
          inventoryOpportunityKey: "cadence:channel-1:1:2026-08-04",
          scheduledAt: "2026-08-04T18:15:00.000Z",
          timezone: "UTC",
          source: "1 hour before organic post",
          state: "SOLD",
          tone: "SOLD",
          blockingReason: null,
          nextOrganicPostAt: null,
          productId: "product-1",
          expectedViews: 1200,
          recommendedPrice: "180",
          minimumPrice: "140",
          currency: "USD",
          existingPlacement: {
            id: "placement-1",
            dealKind: expected === "Leads" ? "LEADS" : "PLACEMENT",
            saleId: "sale-1",
            status: "PUBLISHED",
            displayAgreedPrice,
          },
          organicPostsCountForDay: 3,
          adsCountForDay: 1,
        }}
        advertiserName="Acme"
        saleTitle="August package"
        financeSkipped={expected === "Leads"}
        paymentStatus={expected === "Leads" ? "UNPAID" : "PAID"}
        agreedPrice="175"
        agreedCurrency="USD"
      />,
    );

    expect(screen.getByText("Ad placement")).toBeTruthy();
    expect(screen.getByText("Acme")).toBeTruthy();
    if (expected !== "Leads") expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText(expected)).toBeTruthy();
    if (displayAgreedPrice) expect(screen.queryByText("Agreed 175 USD")).toBeNull();
    expect(screen.queryByText("Product")).toBeNull();
    expect(screen.queryByText("Slot")).toBeNull();
    expect(screen.queryByText(/Recommended/)).toBeNull();
  });

  it("renders available and missed opportunities in user-facing language", () => {
    const base = {
      id: "slot-2",
      channelId: "channel-1",
      date: "2026-08-04",
      scheduledAt: "2026-08-04T12:00:00.000Z",
      timezone: "Europe/Warsaw",
      source: "cadence",
      blockingReason: null,
      nextOrganicPostAt: null,
      productId: null,
      expectedViews: 1200,
      recommendedPrice: "180",
      minimumPrice: "140",
      currency: "USD",
      existingPlacement: null,
      organicPostsCountForDay: 3,
      adsCountForDay: 0,
    } as const;

    render(
      <>
        <CalendarSlotCard slot={{ ...base, state: "AVAILABLE", tone: "AVAILABLE" }} />
        <CalendarSlotCard slot={{ ...base, id: "slot-3", state: "PAST", tone: "PAST" }} />
      </>,
    );

    expect(screen.getByText("Add Ad Slot")).toBeTruthy();
    expect(screen.getByText("Missed ad slot")).toBeTruthy();
    expect(screen.queryByText("Create deal")).toBeNull();
    expect(screen.queryByText("Record sold slot")).toBeNull();
  });
});
