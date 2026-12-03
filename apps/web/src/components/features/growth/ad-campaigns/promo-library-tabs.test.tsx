import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { promoLibraryFilter, PromoLibraryTabs } from "./promo-library-tabs";

describe("promo library", () => {
  it("keeps active, client and archived creatives separated before pagination", () => {
    expect(promoLibraryFilter("active")).toEqual({
      archived: false,
      isClient: false,
    });
    expect(promoLibraryFilter("client")).toEqual({
      archived: false,
      isClient: true,
    });
    expect(promoLibraryFilter("archive")).toEqual({ archived: true });
    const onChange = vi.fn();
    render(<PromoLibraryTabs value="active" onChange={onChange} />);
    expect(screen.getByRole("tab", { name: "Active" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Client" }));
    expect(onChange).toHaveBeenCalledWith("client");
  });
});
