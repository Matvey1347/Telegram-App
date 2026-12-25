import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import type {
  LeadHistoryJob,
  LeadPipelineProgress,
} from "@telegram-system/shared";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { LeadHistoryPanel } from "./lead-history-panel";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ setProgress: vi.fn(), pushToast: vi.fn() }),
}));

const job = (status: LeadHistoryJob["status"]): LeadHistoryJob => ({
  sourceId: "source-1",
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
): LeadPipelineProgress => ({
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
});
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
  return <><button onClick={() => setOpen(true)}>История за 90 дней</button>{open ? <LeadHistoryPanel workspace="workspace-one" sourceId="source-1" canManage enabled /> : null}</>;
}
function open() {
  fireEvent.click(screen.getByRole("button", { name: "История за 90 дней" }));
}
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(leadDiscoveryApi, "pipelineProgress").mockResolvedValue(
    progress(null),
  );
  vi.spyOn(leadDiscoveryApi, "historyAction").mockResolvedValue(job("RUNNING"));
});
describe("source pipeline controls", () => {
  it("starts collection and analysis without per-post requests", async () => {
    const analyze = vi.spyOn(leadDiscoveryApi, "analyze");
    mount();
    expect(leadDiscoveryApi.pipelineProgress).not.toHaveBeenCalled();
    open();
    expect(
      await screen.findByText("Collection has not been started yet"),
    ).toBeInTheDocument();
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
      progress(job("RUNNING")),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Analyze 90 days" }),
    );
    expect(await screen.findByText("Collecting history")).toBeInTheDocument();
    expect(leadDiscoveryApi.historyAction).toHaveBeenCalledWith(
      "source-1",
      "start",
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
    expect(await screen.findByText("Collection finished")).toBeInTheDocument();
    expect(screen.getByText("Analysis continues")).toBeInTheDocument();
    expect(
      screen.queryByText("Analysis finished, candidates are ready"),
    ).not.toBeInTheDocument();
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue({
      ...running,
      analysisEnabled: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(await screen.findByText("Analysis paused")).toBeInTheDocument();
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(running);
    fireEvent.click(
      screen.getByRole("button", { name: "Resume processing" }),
    );
    await waitFor(() =>
      expect(leadDiscoveryApi.historyAction).toHaveBeenLastCalledWith(
        "source-1",
        "resume",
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
      await screen.findByText("Some publications need attention"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Need metadata: 2 · need media analysis: 0 · errors: 1 · unknown result: 3/,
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
      await screen.findByText("Some publications need attention"),
    ).toBeInTheDocument();
    expect(screen.getByText(/need media analysis: 2/)).toBeInTheDocument();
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
      await screen.findByText("Admitted AI operations: 1"),
    ).toBeInTheDocument();
    expect(screen.getByText(/already admitted AI request/)).toBeInTheDocument();
    expect(
      screen.queryByText("Analysis finished, candidates are ready"),
    ).not.toBeInTheDocument();
  });
  it("declares completion only when collection and analysis are finished", async () => {
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockResolvedValue(
      progress(job("COMPLETED")),
    );
    mount();
    open();
    expect(
      await screen.findByText("Analysis finished, candidates are ready"),
    ).toBeInTheDocument();
  });
  it("shows a recoverable error", async () => {
    vi.mocked(leadDiscoveryApi.pipelineProgress).mockRejectedValueOnce(
      new Error("private"),
    );
    mount();
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText("Collection has not been started yet"),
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
      await screen.findByRole("button", { name: "Refresh state" }),
    );
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3));
  });
});
