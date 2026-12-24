import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { CrmFiltersV2 } from "./crm-filters-v2";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

describe("v2 CRM filters", () => {
  it("keeps filters behind ⋯ and shows the active one with a cross", () => {
    const clear = vi.fn();
    render(<CrmFiltersV2 label="Фильтры" active={[{ key: "tag", label: "VIP", clear }]}><p>Sheet filter</p></CrmFiltersV2>);
    expect(screen.queryByText("Sheet filter")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Убрать фильтр: VIP" }));
    expect(clear).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Фильтры" }));
    expect(screen.getByText("Sheet filter")).toBeTruthy();
  });
});
