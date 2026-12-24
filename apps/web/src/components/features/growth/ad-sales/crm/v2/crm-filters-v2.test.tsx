import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmFiltersV2 } from "./crm-filters-v2";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

describe("v2 CRM filters", () => {
  it.each([
    ["ru", "Убрать фильтр: VIP"],
    ["en", "Remove filter: VIP"],
  ] as const)("keeps filters behind ⋯ and shows the active one with a cross (%s)", (locale, remove) => {
    const clear = vi.fn();
    render(<I18nProvider initialLocale={locale}>
      <CrmFiltersV2 label="Filters" active={[{ key: "tag", label: "VIP", clear }]}><p>Sheet filter</p></CrmFiltersV2>
    </I18nProvider>);
    expect(screen.queryByText("Sheet filter")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: remove }));
    expect(clear).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByText("Sheet filter")).toBeTruthy();
  });
});
