import type { DashboardAdPlacement } from "@telegram-system/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { BoardEntry } from "./board-entry";
import { calendarItems } from "./day-calendar-model";

it("identifies the post shortening the top even when another channel has a feed violation", () => {
  const placement: DashboardAdPlacement = {
    id: "one", channelId: "city", adSaleId: "sale", title: "Client", scheduledAt: "2026-12-22T10:00:00Z",
    publishedAt: "2026-12-22T10:00:00Z", topMinutes: 60, feedHours: 24, permanent: false,
    plannedDeleteAt: null, deletedAt: "2026-12-22T12:00:00Z", actualTopMinutes: 60,
    projectedTopMinutes: null, violation: true, reason: "FEED_SHORT", paid: true, hasPost: true,
  };
  const second: DashboardAdPlacement = {
    ...placement, id: "two", channelId: "news", deletedAt: null, actualTopMinutes: 10, reason: "TOP_SHORT",
    coveredBy: { title: "Lunch", kind: "CONTENT", status: "SCHEDULED", at: "2026-12-22T10:10:00Z" },
  };
  const third: DashboardAdPlacement = {
    ...second, id: "three", channelId: "sea",
    coveredBy: { title: "Dinner", kind: "CONTENT", status: "SCHEDULED", at: "2026-12-22T10:20:00Z" },
  };
  render(<BoardEntry items={calendarItems({ placements: [placement, second, third], publications: [] })} titles={["City", "News", "Sea"]} timezone="UTC" ru={false} />);
  const block = screen.getByRole("img");
  expect(block).toHaveAttribute("data-bad", "true");
  fireEvent.mouseEnter(block.parentElement!);
  expect(screen.getByText("News: on top 10 min instead of 1 h")).toBeVisible();
  expect(screen.getByText("10:10, an ordinary post: Lunch")).toBeVisible();
  expect(screen.getByText("City: in the feed 2 h instead of 24 h")).toBeVisible();
  expect(screen.getByText("Sea: 10:20, an ordinary post: Dinner")).toBeVisible();
});
