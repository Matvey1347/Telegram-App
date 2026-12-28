import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DashboardIntakeChannel,
  DashboardIntakeTest,
} from "@telegram-system/shared";
import { getDashboardIntakeTest } from "@/lib/api";
import { IntakeTest } from "./dashboard-intake-test-view";

vi.mock("@/lib/api", () => ({ getDashboardIntakeTest: vi.fn() }));

const win = (views: number, reactions: number, left: number) => ({
  complete: true,
  posts: 2,
  views,
  reactions,
  left,
  accepted: 100,
  remaining: 100 - left,
  totalLeft: left + 10,
});
const ch = (
  id: string,
  title: string,
  day1: ReturnType<typeof win> | null,
  day2 = day1,
): DashboardIntakeChannel => ({
  id,
  title,
  avatarPresentation: null,
  admitted: day1 ? 100 : 20,
  reachedAt: day1 ? "2026-12-01T10:00:00.000Z" : null,
  firstAt: day1 ? "2026-12-01T09:00:00.000Z" : null,
  dataComplete: true,
  day1,
  day2,
  day3: day2,
  week: day1,
});
const base = { since: "2026-12-26T16:29:00.000Z" };
function show(data: DashboardIntakeTest) {
  vi.mocked(getDashboardIntakeTest).mockResolvedValue(data);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <IntakeTest ru />
    </QueryClientProvider>,
  );
}

describe("IntakeTest", () => {
  beforeEach(() => vi.resetAllMocks());

  it("uses the API sample for the title, progress and comparison headings", async () => {
    show({ ...base, sample: 137, startedAt: "2026-12-02T10:00:00.000Z", missing: [], channels: [ch("a", "Канал", win(1, 1, 1))] });
    expect(await screen.findByText("Тест: впуск 137 заявок")).toBeTruthy();
    expect(screen.getByText(/Впущено: 100 \/ 137/)).toBeTruthy();
    expect(screen.getByText("Первые 24 часа после первого впуска")).toBeTruthy();
    expect(screen.getByText("Первые 48 часов после первого впуска")).toBeTruthy();
    expect(screen.getByText("Первые 72 часа после первого впуска")).toBeTruthy();
    expect(screen.getByText(/Отсчёт с 2026-12-26 16:29 UTC/)).toBeTruthy();
    expect(getDashboardIntakeTest).toHaveBeenCalledWith({ since: "2026-12-26T16:29:00.000Z" });
    expect(screen.getAllByRole("cell", { name: "11" })).toHaveLength(3);
  });

  it("shows windows for channels with admissions even before the sample is full", async () => {
    show({
      ...base,
      sample: 100,
      startedAt: null,
      missing: [],
      channels: [
        ch("a", "Прийом дня", win(1, 1, 1)),
        ch("b", "Жіноча сила", null),
        ch("c", "Фрейдзона", null),
      ],
    });
    expect((await screen.findAllByText(/Впущено: 20 \/ 100/)).length).toBe(2);
    expect(screen.getByText(/Впущено: 100 \/ 100/)).toBeTruthy();
    expect((await screen.findAllByRole("table")).length).toBe(3);
  });

  it("shows 24/48/72 comparison and hides figures of a channel with an unfinished journal read", async () => {
    show({
      ...base,
      sample: 100,
      startedAt: "2026-12-02T10:00:00.000Z",
      missing: [],
      channels: [
        ch("a", "Прийом дня", win(900, 10, 5), win(100, 10, 50)),
        ch("b", "Жіноча сила", win(100, 5, 20), win(900, 50, 5)),
        { ...ch("c", "Фрейдзона", win(50, 1, 30), win(50, 1, 30)), dataComplete: false },
      ],
    });
    expect((await screen.findAllByRole("table")).length).toBe(3);
    expect(screen.getAllByText("данные неполные").length).toBeGreaterThan(0);
  });

  it("shows only the main figures until the details are opened", async () => {
    show({ ...base, sample: 100, startedAt: null, missing: [], channels: [
      { ...ch("a", "Прийом дня", win(900, 10, 5)), week: { ...win(1500, 20, 8), complete: false } },
      { ...ch("b", "Фрейдзона", win(50, 1, 30)), dataComplete: false },
    ] });
    expect(await screen.findByText("Осталось 92 из 100")).toBeVisible();
    expect(screen.getByText("вышло 8 · просмотры 1 500", { normalizer: (text) => text.replace(/\s/g, " ") })).toBeVisible();
    expect(screen.queryByText(/Осталось 70/)).toBeNull();
    for (const table of screen.getAllByRole("table")) expect(table).not.toBeVisible();
    expect(screen.getByText(/Методика/)).not.toBeVisible();

    fireEvent.click(screen.getByText("Подробно: 24, 48 и 72 часа"));
    for (const table of screen.getAllByRole("table")) expect(table).toBeVisible();
  });

  it("says that a finished week is a result of 7 days", async () => {
    show({ ...base, sample: 100, startedAt: null, missing: [], channels: [ch("a", "Прийом дня", win(9, 1, 5))] });
    expect(await screen.findByText("вышло 5 · просмотры 9 · итог за 7 дней")).toBeVisible();
  });
});
