import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { IntakeTableEntryV2 } from "./intake-table-v2";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), getDashboardIntakeTable: load }));

const window = (joined: number, left: number, complete = true) => ({ joined, left, remaining: joined - left, complete });
const table = {
  since: "2026-12-26T16:29:00.000Z",
  rows: [
    { id: "a", title: "Synthetic A", photoUrl: null, firstAt: "2026-12-26T17:00:00.000Z", windows: { 24: window(40, 0), 48: window(70, 12), 72: window(90, 25, false) } },
    { id: "b", title: "Synthetic B", photoUrl: null, firstAt: null, windows: null },
  ],
};
const show = async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider initialLocale="ru"><IntakeTableEntryV2 /></I18nProvider>
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: /Тест впуска/ }));
};
const cells = (name: RegExp) => within(screen.getByRole("row", { name })).getAllByRole("cell").map((cell) => cell.textContent);
beforeEach(() => load.mockReset());

it("shows joined, left and stayed of every channel for 24, 48 and 72 hours", async () => {
  load.mockResolvedValue(table);
  await show();
  await screen.findByRole("table");
  // A real zero stays a zero; the running window says so.
  expect(cells(/Synthetic A/)).toEqual(["40", "0", "40", "70", "12", "58", "90идёт", "25", "65"]);
  // A channel without data has dashes, not zeros.
  expect(cells(/Synthetic B/)).toEqual(Array(9).fill("—"));
  expect(screen.getAllByRole("columnheader", { name: "Осталось" })).toHaveLength(3);
});

it("offers to retry when the figures did not load", async () => {
  load.mockRejectedValueOnce(new Error("down")).mockResolvedValue(table);
  await show();
  await screen.findByText("Не удалось загрузить тест впуска");
  await userEvent.click(screen.getByRole("button", { name: /Повторить|Retry|Ещё раз/ }));
  await screen.findByRole("table");
});

it("says why the table is empty instead of showing bare headings", async () => {
  load.mockResolvedValue({ ...table, rows: [] });
  await show();
  await screen.findByText("Нет своих каналов, рекламный трафик которых вам виден");
  expect(screen.queryByRole("table")).toBeNull();
});
