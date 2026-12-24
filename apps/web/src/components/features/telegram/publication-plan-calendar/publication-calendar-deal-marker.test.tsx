import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { DealGroupMarker } from "./publication-calendar-deal-marker";
import { CALENDAR_GRID_MIN_WIDTH_CLASS } from "./publication-calendar-index";

function adEvent(id: string, over: Partial<TelegramPublicationPlanCalendarEvent> = {}): TelegramPublicationPlanCalendarEvent {
  return {
    id,
    channelId: `ch-${id}`,
    scheduledAt: "2026-12-17T10:00:00.000Z",
    title: "Buyer",
    kind: "AD",
    slotId: null,
    adSaleId: "sale-1",
    channelAvatarUrl: `https://cdn.example/channel-${id}.jpg`,
    avatarUrl: "https://cdn.example/buyer.jpg",
    ...over,
  };
}

describe("DealGroupMarker advertiser avatar", () => {
  it("shows the buyer avatar, not channel avatars, for a multi-channel ad deal", () => {
    const { container } = render(<DealGroupMarker group={[adEvent("a"), adEvent("b")]} />);
    const sources = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? "");
    expect(sources.some((src) => src.includes("buyer.jpg"))).toBe(true);
    expect(sources.some((src) => src.includes("channel-"))).toBe(false);
  });
});

describe("DealGroupMarker fallback", () => {
  it("falls back to the icon avatar without channel photos when the buyer has no photo", () => {
    const { container } = render(
      <DealGroupMarker group={[adEvent("a", { avatarUrl: null }), adEvent("b", { avatarUrl: null })]} />,
    );
    expect([...container.querySelectorAll("img")].some((img) => (img.getAttribute("src") ?? "").includes("channel-"))).toBe(false);
    expect(container.textContent).toContain("Ad");
  });
});

describe("publication calendar day width", () => {
  it("uses a grid at least 10% wider than the old 700px", () => {
    const px = Number(/min-w-\[(\d+)px\]/.exec(CALENDAR_GRID_MIN_WIDTH_CLASS)?.[1]);
    expect(px).toBeGreaterThanOrEqual(770);
    expect(px).toBeLessThanOrEqual(805);
  });
});
