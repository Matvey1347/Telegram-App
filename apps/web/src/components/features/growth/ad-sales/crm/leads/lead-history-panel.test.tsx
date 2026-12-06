import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import type {
  LeadHistoryJob,
  LeadPipelineProgress,
} from "@telegram-system/shared";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { clearAccessToken, setAccessToken } from "@/lib/features/identity/auth";
import { LeadHistoryPanel } from "./lead-history-panel";
import {
  controlsFixture,
  receiptFixture,
} from "./lead-history-command.test-support";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ setProgress: vi.fn(), pushToast: vi.fn() }),
}));

const scope = { workspaceId: "workspace-one", actorId: "actor-one" };
const job = (status: LeadHistoryJob["status"]): LeadHistoryJob => ({
  sourceId: "source-1",
  generationId: "generation-1",
  status,
  phase: "HISTORY_COLLECTION_ONLY",
  cutoffAt: "2026-08-01T00:00:00.000Z",
  pages: 2,
  received: 100,
  coverage: "UNPROVEN",
  startedAt: "2026-11-01T00:00:00.000Z",
  completedAt: null,
  lastErrorCode: null,
});
const progress = (
  collection: LeadHistoryJob | null,
  overrides: Partial<LeadPipelineProgress> = {},
): LeadPipelineProgress => {
  const result: LeadPipelineProgress = {
    collection,
    analysisEnabled: true,
    reconciliationPending: false,
    admittedAiOperations: 0,
    analysis: {
      waiting: 0,
      running: 0,
      completed: 0,
      needsMetadata: 0,
      needsMediaAnalysis: 0,
      failed: 0,
      unknown: 0,
      other: 0,
    },
    ...overrides,
  };
  return {
    ...result,
    controls:
      "controls" in overrides ? overrides.controls : controlsFixture(result),
  };
};
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <HistoryHarness />
    </QueryClientProvider>,
  );
  return client;
}
function HistoryHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>История за 90 дней</button>
      {open ? (
        <LeadHistoryPanel
          scope={scope}
          sourceId="source-1"
          canManage
          enabled
          canStartOrResume
        />
      ) : null}
    </>
  );
}
function open() {
  fireEvent.click(screen.getByRole("button", { name: "История за 90 дней" }));
}
beforeEach(() => {
  sessionStorage.clear();
  localStorage.setItem("selected-workspace-id", scope.workspaceId);
  setAccessToken(
    `fixture.${btoa(JSON.stringify({ sub: scope.actorId })).replace(/=+$/, "")}.unsigned`,
  );
  vi.restoreAllMocks();
  vi.spyOn(leadDiscoveryApi, "pipelineProgress").mockResolvedValue(
    progress(null),
  );
  vi.spyOn(leadDiscoveryApi, "historyCommands").mockResolvedValue([]);
  vi.spyOn(leadDiscoveryApi, "historyCommandReceipt");
  vi.spyOn(leadDiscoveryApi, "admitHistoryCommand").mockImplementation(
    async (_scope, id, input) => receiptFixture(id, input),
  );
});
afterEach(() => {
  sessionStorage.clear();
  localStorage.removeItem("selected-workspace-id");
  clearAccessToken();
});
describe("source pipeline controls", () => {
  it("starts collection and analysis without per-post requests", async () => {
    const analyze = vi.spyOn(leadDiscoveryApi, "analyze");
    mount();
    expect(leadDiscoveryApi.pipelineProgress).not.toHaveBeenCalled();
    open();
    expect(
      await screen.findByText("Сбор ещё не запускался"),
    ).toBeInTheDocument();
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
      progress(job("RUNNING")),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Проанализировать 90 дней" }),
    );
    expect(await screen.findByText("Собираем историю")).toBeInTheDocument();
    expect(leadDiscoveryApi.admitHistoryCommand).toHaveBeenCalledWith(
      scope,
      "source-1",
      expect.objectContaining({
        kind: "START",
        expectedGenerationId: null,
        clientCommandId: expect.any(String),
      }),
    );
    expect(analyze).not.toHaveBeenCalled();
  });
  it("shows completed collection and running analysis and can pause then resume", async () => {
    const running = progress(job("COMPLETED"), {
      analysis: {
        waiting: 4,
        running: 1,
        completed: 3,
        needsMetadata: 0,
        needsMediaAnalysis: 0,
        failed: 0,
        unknown: 0,
        other: 0,
      },
    });
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(running);
    mount();
    open();
    expect(await screen.findByText("Сбор завершён")).toBeInTheDocument();
    expect(screen.getByText("Анализ продолжается")).toBeInTheDocument();
    expect(
      screen.queryByText("Анализ завершён, кандидаты готовы"),
    ).not.toBeInTheDocument();
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue({
      ...running,
      analysisEnabled: false,
      controls: {
        canStart: false,
        canPause: false,
        canResume: true,
        restartRequired: false,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Пауза" }));
    expect(await screen.findByText("Анализ на паузе")).toBeInTheDocument();
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(running);
    fireEvent.click(
      screen.getByRole("button", { name: "Продолжить обработку" }),
    );
    await waitFor(() =>
      expect(leadDiscoveryApi.admitHistoryCommand).toHaveBeenLastCalledWith(
        scope,
        "source-1",
        expect.objectContaining({
          kind: "RESUME",
          expectedGenerationId: "generation-1",
          clientCommandId: expect.any(String),
        }),
      ),
    );
  });
  it("separates review states from successful completion", async () => {
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
      progress(job("COMPLETED"), {
        analysis: {
          waiting: 0,
          running: 0,
          completed: 6,
          needsMetadata: 2,
          needsMediaAnalysis: 0,
          failed: 1,
          unknown: 3,
          other: 0,
        },
      }),
    );
    mount();
    open();
    expect(
      await screen.findByText("Есть публикации, требующие внимания"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Нужны метаданные: 2 · нужен анализ медиа: 0 · ошибки: 1 · неизвестный результат: 3/,
      ),
    ).toBeInTheDocument();
  });
  it("shows unprocessed media as needing attention", async () => {
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
      progress(job("COMPLETED"), {
        analysis: {
          waiting: 0,
          running: 0,
          completed: 0,
          needsMetadata: 0,
          needsMediaAnalysis: 2,
          failed: 0,
          unknown: 0,
          other: 0,
        },
      }),
    );
    mount();
    open();
    expect(
      await screen.findByText("Есть публикации, требующие внимания"),
    ).toBeInTheDocument();
    expect(screen.getByText(/нужен анализ медиа: 2/)).toBeInTheDocument();
  });
  it("shows admitted operations while paused", async () => {
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
      progress(job("COMPLETED"), {
        analysisEnabled: false,
        admittedAiOperations: 1,
      }),
    );
    mount();
    open();
    expect(
      await screen.findByText("Допущенные AI-операции: 1"),
    ).toBeInTheDocument();
    expect(screen.getByText(/Уже допущенный AI-запрос/)).toBeInTheDocument();
    expect(
      screen.queryByText("Анализ завершён, кандидаты готовы"),
    ).not.toBeInTheDocument();
  });
  it("declares completion only when collection and analysis are finished", async () => {
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
      progress(job("COMPLETED")),
    );
    mount();
    open();
    expect(
      await screen.findByText("Анализ завершён, кандидаты готовы"),
    ).toBeInTheDocument();
  });
  it("shows a recoverable error", async () => {
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockRejectedValueOnce(
      new Error("private"),
    );
    mount();
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Не удалось загрузить",
    );
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(
      await screen.findByText("Сбор ещё не запускался"),
    ).toBeInTheDocument();
  });
  it("refreshes source, feed and candidate caches", async () => {
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
      progress(job("RUNNING")),
    );
    const client = mount();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Обновить состояние" }),
    );
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3));
  });
  it("polls only a visible active progress panel, never polls receipts, and stops after terminal progress", async () => {
    vi.useFakeTimers();
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    try {
      vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
        progress(job("RUNNING")),
      );
      mount();
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(leadDiscoveryApi.pipelineProgress).not.toHaveBeenCalled();
      open();
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(leadDiscoveryApi.pipelineProgress).toHaveBeenCalledTimes(1);
      expect(leadDiscoveryApi.historyCommands).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTimeAsync(5_005));
      expect(leadDiscoveryApi.pipelineProgress).toHaveBeenCalledTimes(2);
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(leadDiscoveryApi.pipelineProgress).toHaveBeenCalledTimes(2);
      vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
        progress(job("COMPLETED")),
      );
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => vi.advanceTimersByTimeAsync(5_005));
      expect(screen.getByText("Сбор завершён")).toBeInTheDocument();
      const reads = vi.mocked(leadDiscoveryApi.pipelineProgress).mock.calls
        .length;
      await act(async () => vi.advanceTimersByTimeAsync(120_000));
      expect(leadDiscoveryApi.pipelineProgress).toHaveBeenCalledTimes(reads);
      // Visibility resume may refresh the open list once; no receipt polling.
      expect(
        vi.mocked(leadDiscoveryApi.historyCommands).mock.calls.length,
      ).toBeLessThanOrEqual(2);
      expect(leadDiscoveryApi.historyCommandReceipt).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("bounds automatic progress reads to 24 follow-ups per visible open panel", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
        progress(job("RUNNING")),
      );
      mount();
      open();
      await act(async () => vi.advanceTimersByTimeAsync(1));
      for (let i = 0; i < 26; i++)
        await act(async () => vi.advanceTimersByTimeAsync(5_005));
      expect(leadDiscoveryApi.pipelineProgress).toHaveBeenCalledTimes(25);
      expect(leadDiscoveryApi.historyCommands).toHaveBeenCalledTimes(1);
      expect(leadDiscoveryApi.historyCommandReceipt).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
