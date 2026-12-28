import "@/components/ui/v2/dialog-test";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { renderInRussian } from "@/test/render-with-i18n";
import { CampaignsToolbar } from "./campaigns-toolbar";

it("keeps the sorting and the filters side by side and says an unusual order", async () => {
  const props = { onSort: vi.fn(), onFilters: vi.fn(), filtersOpen: false, filtersInDialog: false };
  const view = renderInRussian(<CampaignsToolbar {...props} sort="date_desc" />);
  expect(screen.queryByRole("button", { name: /^дата:/ })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Сортировка" }));
  await userEvent.click(screen.getByRole("option", { name: "Расходы" }));
  expect(props.onSort).toHaveBeenLastCalledWith("cost_desc");

  view.rerender(<CampaignsToolbar {...props} sort="cost_desc" />);
  await userEvent.click(screen.getByRole("button", { name: /^Порядок: по убыванию/ }));
  expect(props.onSort).toHaveBeenLastCalledWith("cost_asc");
  await userEvent.click(screen.getByRole("button", { name: "расходы: по убыванию" }));
  expect(props.onSort).toHaveBeenLastCalledWith("date_desc");

  const filters = screen.getByRole("button", { name: "Фильтры" });
  expect(filters).toHaveAttribute("aria-expanded", "false");
  expect(filters).toHaveAttribute("aria-controls", "filter-panel");
  await userEvent.click(filters);
  expect(props.onFilters).toHaveBeenCalledOnce();
  view.rerender(<CampaignsToolbar {...props} sort="date_desc" filtersInDialog />);
  expect(filters).toHaveAttribute("aria-haspopup", "dialog");
});
