import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DashboardChannelBreakEven as Channel } from "@telegram-system/shared";
import { DashboardChannelBreakEven } from "./dashboard-channel-break-even";

const channels: Channel[] = [
  {
    id: "one",
    title: "News",
    adRevenue: 8,
    subscriberLoss: 8,
    subscriberChange: {
      opening: 1000,
      closing: 992,
      openingAt: "2026-11-01T12:00:00Z",
      closingAt: "2026-11-02T12:00:00Z",
      partial: false,
    },
    mutualPromotionArrivals: 2,
    mutualPromotionCoverage: "measured",
  },
  {
    id: "two",
    title: "Music",
    adRevenue: 3,
    subscriberLoss: 2,
    subscriberChange: null,
    mutualPromotionArrivals: 20,
    mutualPromotionCoverage: "measured",
  },
];

describe("channel break-even", () => {
  it("uses the entered price and clips surplus joins per channel before comparing total revenue", () => {
    const { rerender } = render(
      <DashboardChannelBreakEven channels={channels} currency="USD" />,
    );
    const price = screen.getByRole("textbox", {
      name: "Cost per request (USD)",
    });
    fireEvent.change(price, { target: { value: "2,5" } });

    const news = within(screen.getByRole("row", { name: /News/ }));
    expect(news.getByText("1,000 → 992")).toBeInTheDocument();
    expect(news.getByText("15.00 $")).toBeInTheDocument();
    expect(
      within(screen.getByRole("row", { name: /Music/ })).getByText("0.00 $"),
    ).toBeInTheDocument();
    expect(screen.getByText("11.00 $")).toBeInTheDocument();
    expect(screen.getByText("4.00 $")).toBeInTheDocument();

    rerender(<DashboardChannelBreakEven />);
    rerender(
      <DashboardChannelBreakEven
        channels={[{ ...channels[0], adRevenue: 100 }]}
        currency="USD"
      />,
    );
    expect(screen.getByRole("textbox")).toHaveValue("2,5");
    expect(screen.getByText("0.00 $")).toBeInTheDocument();
  });

  it("shows missing data separately from zero and rejects a negative price", () => {
    render(
      <DashboardChannelBreakEven
        currency="USD"
        channels={[
          channels[0],
          { ...channels[1], subscriberLoss: null, subscriberChange: null },
        ]}
      />,
    );
    const price = screen.getByRole("textbox");
    fireEvent.change(price, { target: { value: "3" } });
    expect(screen.getByText("Cost for channels with data")).toBeInTheDocument();
    expect(
      screen.getByText("Additional ad revenue needed for measured channels")
        .nextElementSibling,
    ).toHaveTextContent("10.00 $");
    fireEvent.change(price, { target: { value: "-1" } });
    expect(price).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("18.00 $")).not.toBeInTheDocument();
  });

  it("loads a saved workspace price, estimates cost with partial VP data, and saves a new price on blur", async () => {
    const save = vi.fn().mockResolvedValue({ amount: 7, currency: "USD" });
    render(
      <DashboardChannelBreakEven
        currency="USD"
        savedPrice={{ amount: 5, currency: "USD" }}
        canEditPrice
        onSavePrice={save}
        channels={[
          {
            ...channels[0],
            mutualPromotionArrivals: null,
            mutualPromotionCoverage: "partial",
            avatarPresentation: {
              type: "image",
              id: "one",
              url: "/news.webp",
              name: "News",
            },
          },
        ]}
      />,
    );
    const price = screen.getByRole("textbox");
    const row = screen.getByRole("row", { name: /News/ });
    expect(price).toHaveValue("5");
    expect(row.querySelector("img")).toHaveAttribute("src", "/news.webp");
    expect(within(row).getByText("40.00 $")).toBeInTheDocument();
    fireEvent.change(price, { target: { value: "7" } });
    expect(within(row).getByText("56.00 $")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    fireEvent.blur(price);
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({ amount: 7, currency: "USD" }),
    );
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("shows signed delta and sorts either way, leaving unavailable values last and restoring the original order", () => {
    const noHistory = {
      ...channels[0],
      id: "third",
      title: "Archive",
      subscriberLoss: null,
    };
    render(
      <DashboardChannelBreakEven
        channels={[noHistory, ...channels]}
        savedPrice={{ amount: 2.5, currency: "USD" }}
        currency="USD"
      />,
    );
    const table = within(screen.getByRole("table"));
    const names = () =>
      table.getAllByRole("rowheader").map((cell) => cell.textContent);
    expect(names()).toEqual([
      expect.stringContaining("Archive"),
      expect.stringContaining("News"),
      expect.stringContaining("Music"),
    ]);
    expect(
      within(table.getByRole("row", { name: /News/ })).getByText("-7.00 $"),
    ).toBeInTheDocument();
    expect(
      within(table.getByRole("row", { name: /Music/ })).getByText("+3.00 $"),
    ).toBeInTheDocument();

    const delta = table.getByRole("button", { name: "Delta" });
    fireEvent.click(delta);
    expect(table.getByRole("columnheader", { name: "Delta" })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    expect(names()).toEqual([
      expect.stringContaining("Music"),
      expect.stringContaining("News"),
      expect.stringContaining("Archive"),
    ]);
    fireEvent.click(delta);
    expect(table.getByRole("columnheader", { name: "Delta" })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    expect(names()).toEqual([
      expect.stringContaining("News"),
      expect.stringContaining("Music"),
      expect.stringContaining("Archive"),
    ]);

    fireEvent.click(table.getByRole("button", { name: "Channel" }));
    expect(names()).toEqual([
      expect.stringContaining("Archive"),
      expect.stringContaining("Music"),
      expect.stringContaining("News"),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Reset sorting" }));
    expect(names()).toEqual([
      expect.stringContaining("Archive"),
      expect.stringContaining("News"),
      expect.stringContaining("Music"),
    ]);
    expect(
      table.getByRole("columnheader", { name: "Channel" }),
    ).not.toHaveAttribute("aria-sort");
  });
});
