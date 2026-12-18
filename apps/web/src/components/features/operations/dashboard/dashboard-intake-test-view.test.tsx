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
});
const ch = (
  id: string,
  title: string,
  day1: ReturnType<typeof win> | null,
  week = day1,
): DashboardIntakeChannel => ({
  id,
  title,
  avatarPresentation: null,
  admitted: day1 ? 500 : 120,
  reachedAt: day1 ? "2026-12-01T10:00:00.000Z" : null,
  day1,
  week,
});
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

  it("shows the progress and an empty state until every channel reached 500", async () => {
    show({
      sample: 500,
      startedAt: null,
      missing: [],
      channels: [
        ch("a", "Прийом дня", win(1, 1, 1)),
        ch("b", "Жіноча сила", null),
        ch("c", "Фрейдзона", null),
      ],
    });
    expect((await screen.findAllByText(/Впущено: 120 \/ 500/)).length).toBe(2);
    expect(screen.getByText(/стартует автоматически/)).toBeTruthy();
  });

  it("highlights the best channel for the first day and the week and lists missing channels", async () => {
    show({
      sample: 500,
      startedAt: "2026-12-02T10:00:00.000Z",
      missing: ["Фрейдзона"],
      channels: [
        { ...ch("a", "Прийом дня", win(900, 10, 5), win(100, 10, 50)) },
        { ...ch("b", "Жіноча сила", win(100, 5, 20), win(900, 50, 5)) },
      ],
    });
    const statuses = await screen.findAllByRole("status");
    expect(statuses[0].textContent).toContain(
      "Лучше всего отреагировал: Прийом дня",
    );
    expect(statuses[1].textContent).toContain(
      "Лучше всего отреагировал: Жіноча сила",
    );
    expect(screen.getByRole("alert").textContent).toContain("Фрейдзона");
    expect(screen.getByText(/Старт теста \(автоматически\)/)).toBeTruthy();
  });
});
