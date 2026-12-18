import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DashboardComparison } from "@telegram-system/shared";
import { DashboardChannelRating } from "./dashboard-channel-rating";

const m = (o: object) => ({
  earned: null,
  unsubscribed: null,
  reach24: null,
  reach48: null,
  reach72: null,
  requestPrice: 1,
  breakEvenInvestment: null,
  ...o,
});
const period = (rows: Record<string, object>) => ({
  from: "",
  to: "",
  overall: m({}),
  sales: null,
  channels: Object.entries(rows).map(([id, o]) => ({
    id,
    title: id,
    photoUrl: null,
    metrics: m(o),
  })),
});
const data = (cur: Record<string, object>, prev: Record<string, object>) =>
  ({
    currency: "UAH",
    periods: [period(cur), period(prev)],
    postcardTheory: {
      selected: { from: "", to: "", channels: [] },
      months: [],
    },
  }) as unknown as DashboardComparison;

describe("DashboardChannelRating", () => {
  it("shows an empty state without enough data", () => {
    render(<DashboardChannelRating data={data({ a: {} }, { a: {} })} />);
    expect(screen.getByRole("status").textContent).toContain(
      "Not enough data",
    );
  });

  it("shows best, worst and the class of every channel", () => {
    render(
      <DashboardChannelRating
        data={data(
          {
            Top: { reach72: 150, earned: 300, breakEvenInvestment: 50 },
            Low: { reach72: 50, earned: 10, breakEvenInvestment: 400 },
          },
          { Top: { reach72: 100 }, Low: { reach72: 100 } },
        )}
      />,
    );
    expect(screen.getByText("Best")).toBeTruthy();
    expect(screen.getByText("Worst")).toBeTruthy();
    expect(screen.getByText("Main: keep sending traffic")).toBeTruthy();
    expect(screen.getByText("Top up with overflow only")).toBeTruthy();
  });
});
