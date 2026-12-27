import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { writeRememberedTab } from "@/lib/remembered-tab-cookie";
import { describe, expect, it, vi } from "vitest";
import { promoLibraryFilter, PromoLibraryTabs, usePromoLibraryTab } from "./promo-library-tabs";

const design = vi.hoisted(() => ({ value: "classic" }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: design.value } }) }));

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

  it("does not open a remembered «Заливы» tab in the classic design", () => {
    writeRememberedTab("ads-promo-library", "w", "leads");
    const tab = () => renderHook(() => usePromoLibraryTab("w")[0]).result.current;
    design.value = "v2";
    expect(tab()).toBe("leads");
    design.value = "classic";
    expect(tab()).toBe("active");
  });
});
