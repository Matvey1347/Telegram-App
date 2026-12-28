import "./dialog-test";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { renderInRussian } from "@/test/render-with-i18n";
import { SortControl } from "./sort-control";

it("shows the order icon beside the sorting button and changes each on its own", async () => {
  const onSort = vi.fn();
  const options = [{ value: "date", label: "Дата" }, { value: "cost", label: "Расходы" }] as const;
  const view = renderInRussian(<SortControl field="date" direction="desc" options={options} onSort={onSort} />);
  const order = screen.getByRole("button", { name: "Порядок: по убыванию. Сменить на: по возрастанию" });
  expect(order.querySelector(".lucide-arrow-down-wide-narrow")).not.toBeNull();
  await userEvent.click(order);
  expect(onSort).toHaveBeenLastCalledWith("date", "asc");

  await userEvent.click(screen.getByRole("button", { name: "Сортировка" }));
  await userEvent.click(screen.getByRole("option", { name: "Расходы" }));
  expect(onSort).toHaveBeenLastCalledWith("cost");

  view.rerender(<SortControl field="date" direction="asc" options={options} onSort={onSort} />);
  expect(screen.getByRole("button", { name: /^Порядок: по возрастанию/ }).querySelector(".lucide-arrow-up-narrow-wide")).not.toBeNull();
});
