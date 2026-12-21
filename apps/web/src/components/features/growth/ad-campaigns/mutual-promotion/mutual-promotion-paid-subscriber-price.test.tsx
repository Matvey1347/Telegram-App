import { render, screen } from "@testing-library/react";
import type { MutualPromotionFolderListItem } from "@telegram-system/shared";
import { describe, expect, it, vi } from "vitest";
import { MutualPromotionPaidSubscriberPrice } from "./mutual-promotion-paid-subscriber-price";

const display = vi.hoisted(() => ({ rates: undefined as unknown[] | undefined }));
vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceDisplay: () => ({ canChoose: true, setCurrency: () => undefined, rates: display.rates }),
}));

const channel = {
  role: "PAID",
  stats: { subscriberPrice: 9, currency: "UAH" },
  kpi: {
    currency: "UAH",
    targetFrom: null,
    targetTo: 9,
    acceptableFrom: null,
    acceptableTo: null,
    stopFrom: 12,
    stopTo: null,
  },
} as unknown as MutualPromotionFolderListItem["channels"][number];

describe("MutualPromotionPaidSubscriberPrice", () => {
  it("uses the configured KPI boundaries for target, ok and stop colors", () => {
    const { rerender } = render(
      <MutualPromotionPaidSubscriberPrice channel={channel} />,
    );
    expect(screen.getByText("9 UAH")).toHaveClass("text-emerald-300");

    rerender(
      <MutualPromotionPaidSubscriberPrice
        channel={{
          ...channel,
          stats: { ...channel.stats, subscriberPrice: 9.01 },
        }}
      />,
    );
    expect(screen.getByText("9.01 UAH")).toHaveClass("text-yellow-300");

    rerender(
      <MutualPromotionPaidSubscriberPrice
        channel={{
          ...channel,
          stats: { ...channel.stats, subscriberPrice: 12 },
        }}
      />,
    );
    expect(screen.getByText("12 UAH")).toHaveClass("text-rose-300");
  });

  it("shows a CNY price in UAH, also in the aria-label (R9443)", () => {
    display.rates = [{ id: "r", baseCurrency: "CNY", targetCurrency: "UAH", rate: 6, date: "2026-12-21" }];
    render(
      <MutualPromotionPaidSubscriberPrice
        channel={{ ...channel, stats: { subscriberPrice: 2, currency: "CNY" } } as typeof channel}
      />,
    );
    const button = screen.getByRole("button");
    expect(button).toHaveAttribute("aria-label", expect.stringContaining("12 UAH"));
    expect(button.getAttribute("aria-label")).not.toContain("CNY");
    display.rates = undefined;
  });

  it("keeps CNY with a note in the aria-label when the rate is missing (R9443)", () => {
    display.rates = undefined;
    render(
      <MutualPromotionPaidSubscriberPrice
        channel={{ ...channel, stats: { subscriberPrice: 2, currency: "CNY" } } as typeof channel}
      />,
    );
    expect(screen.getByRole("button").getAttribute("aria-label")).toContain("2 CNY · Exchange rate unavailable");
  });
});
