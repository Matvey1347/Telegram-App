import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PublicationCalendarVpStrips } from "./publication-calendar-vp-strip-bar";
import type { VpStrip } from "./publication-calendar-vp-strips";

const ev = (channelId: string) => ({
  id: channelId, channelId, scheduledAt: "2026-12-15T10:00:00Z", title: "ZZ", kind: "VP" as const, slotId: null,
});
const strip = (over: Partial<VpStrip>): VpStrip => ({
  planKey: "a", title: "Листівки", startColumn: 2, endColumn: 4, row: 1,
  continuesBefore: false, continuesAfter: true, events: [ev("c1"), ev("c2")], views: 2432, ...over,
});

describe("PublicationCalendarVpStrips", () => {
  it("renders a stretched bar with title, views and arrow, and opens on click", () => {
    const onOpen = vi.fn();
    render(<PublicationCalendarVpStrips strips={[strip({}), strip({ planKey: "b", row: 2, title: "Other" })]} onOpen={onOpen} />);
    const bars = screen.getAllByTestId("vp-strip");
    expect(bars).toHaveLength(2);
    expect(bars[0]).toHaveStyle({ gridColumn: "2 / 5", gridRow: "1" });
    expect(bars[1]).toHaveStyle({ gridRow: "2" });
    expect(screen.getAllByLabelText("Continues next week").length).toBe(2);
    expect(screen.getAllByText("Листівки").length).toBe(1);
    fireEvent.click(bars[0]);
    expect(onOpen).toHaveBeenCalledWith(strip({}).events);
  });

  it("renders nothing without strips", () => {
    const { container } = render(<PublicationCalendarVpStrips strips={[]} onOpen={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
