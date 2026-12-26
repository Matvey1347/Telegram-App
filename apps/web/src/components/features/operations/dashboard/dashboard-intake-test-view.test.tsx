import { render, screen } from "@testing-library/react";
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
  totalLeft: left,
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
  day1,
  day2,
  day3: day2,
  week: day1,
});
const base = { since: "2026-12-27T10:00:00.000Z", sinceExplicit: true };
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
    expect(screen.getByText(/Отсчёт с 2026-12-27 10:00 UTC/)).toBeTruthy();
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

  it("shows 24/48/72 comparison and the unset-start warning", async () => {
    show({
      ...base,
      sinceExplicit: false,
      sample: 100,
      startedAt: "2026-12-02T10:00:00.000Z",
      missing: [],
      channels: [
        ch("a", "Прийом дня", win(900, 10, 5), win(100, 10, 50)),
        ch("b", "Жіноча сила", win(100, 5, 20), win(900, 50, 5)),
        ch("c", "Фрейдзона", win(50, 1, 30), win(50, 1, 30)),
      ],
    });
    expect((await screen.findAllByRole("table")).length).toBe(3);
    expect(screen.getByText(/Старт нового впуска не задан/)).toBeTruthy();
  });
});
