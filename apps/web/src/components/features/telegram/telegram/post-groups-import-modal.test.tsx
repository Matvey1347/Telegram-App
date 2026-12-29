import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PostGroupsImportModal } from "./post-groups-import-modal";

const api = vi.hoisted(() => ({
  importPostGroupsJob: vi.fn(),
  fileImportOutcome: vi.fn(),
  select: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: {
    importPostGroupsJob: api.importPostGroupsJob,
    fileImportOutcome: api.fileImportOutcome,
  },
  workspaceMembersApi: { select: api.select },
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: vi.fn(), retry: vi.fn() }),
  useWorkspaceJob: () => ({ job: null }),
}));

const job = (changes: object = {}) => ({
  id: "job",
  status: "SUCCEEDED",
  canRetry: false,
  progress: { phase: "SAVING", completed: 1, total: 1, failed: 0 },
  failures: [],
  error: null,
  ...changes,
});

describe("group import modal", () => {
  it("keeps data on failure, shows a body loader without a progress toast, and closes on success", async () => {
    let reject!: (error: Error) => void;
    api.importPostGroupsJob.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    const onClose = vi.fn();
    renderWithI18n(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <PostGroupsImportModal
            open
            channelId="channel"
            onClose={onClose}
            onImported={vi.fn().mockResolvedValue(undefined)}
            mode="groups"
            onModeChange={vi.fn()}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );
    const json = '[{"title":"Books"}]';
    fireEvent.paste(screen.getByRole("region"), {
      clipboardData: { files: [], getData: () => json },
    });
    const submit = screen.getByRole("button", { name: /import 1 groups/i });
    fireEvent.click(submit);
    expect(
      await screen.findByRole("status", { name: /processing/i }),
    ).toBeInTheDocument();
    expect(submit).toBeDisabled();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => reject(new Error("Import unavailable")));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "nothing is imported twice",
    );
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue(json);
    expect(
      screen.queryByRole("status", { name: /processing/i }),
    ).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    api.importPostGroupsJob.mockResolvedValueOnce({
      job: job({
        status: "FAILED",
        progress: { phase: "SAVING", completed: 0, total: 1, failed: 1 },
        failures: [{ stepKey: "0", error: { code: "FAILED" } }],
      }),
    });
    api.fileImportOutcome.mockResolvedValueOnce({ done: [] });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api.importPostGroupsJob).toHaveBeenCalledTimes(2),
    );
    expect(await screen.findByText(/0.*1/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("textbox") as HTMLTextAreaElement).value,
    ).toContain("Books");
    api.importPostGroupsJob.mockResolvedValueOnce({ job: job() });
    fireEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("keeps only the groups not imported for a safe retry after a stopped import", async () => {
    api.importPostGroupsJob.mockResolvedValueOnce({
      job: job({
        status: "CANCELLED",
        progress: { phase: "SAVING", completed: 1, total: 2, failed: 1 },
        failures: [{ stepKey: "1", error: { code: "FAILED" } }],
      }),
    });
    api.fileImportOutcome.mockResolvedValueOnce({ done: [0] });
    const onClose = vi.fn();
    renderWithI18n(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <PostGroupsImportModal
            open
            channelId="channel"
            onClose={onClose}
            onImported={vi.fn().mockResolvedValue(undefined)}
            mode="groups"
            onModeChange={vi.fn()}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );
    fireEvent.paste(screen.getByRole("region"), {
      clipboardData: {
        files: [],
        getData: () => '[{"title":"Books"},{"title":"Art"}]',
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /import 2 groups/i }));
    await waitFor(() =>
      expect(
        (screen.getByRole("textbox") as HTMLTextAreaElement).value,
      ).not.toContain("Books"),
    );
    expect(
      (screen.getByRole("textbox") as HTMLTextAreaElement).value,
    ).toContain("Art");
    expect(screen.getByText(/^Import stopped: 1 successful/)).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes after a successful import even when refreshing the list fails", async () => {
    api.importPostGroupsJob.mockResolvedValueOnce({ job: job() });
    const onClose = vi.fn();
    renderWithI18n(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <PostGroupsImportModal
            open
            channelId="channel"
            onClose={onClose}
            onImported={vi.fn().mockRejectedValue(new Error("Offline"))}
            mode="groups"
            onModeChange={vi.fn()}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );
    fireEvent.paste(screen.getByRole("region"), {
      clipboardData: { files: [], getData: () => '[{"title":"Books"}]' },
    });
    fireEvent.click(screen.getByRole("button", { name: /import 1 groups/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});
