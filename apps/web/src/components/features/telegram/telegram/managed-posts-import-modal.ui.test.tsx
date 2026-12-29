import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { ManagedPostsImportModal } from "./managed-posts-import-modal";

const api = vi.hoisted(() => ({
  importManagedPostsJob: vi.fn(),
  fileImportOutcome: vi.fn(),
}));
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: vi.fn(), retry: vi.fn() }),
  useWorkspaceJob: () => ({ job: null }),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: {
    importManagedPostsJob: api.importManagedPostsJob,
    fileImportOutcome: api.fileImportOutcome,
    postGroupSummaries: vi.fn().mockResolvedValue([]),
    lookupManagedPosts: vi.fn().mockResolvedValue({ items: [] }),
  },
}));
vi.mock("./managed-posts-import-workspace", () => ({
  ManagedPostsImportWorkspace: () => <div data-testid="rows" />,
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
const json = '[{"title":"Post","text":"Body"}]';

function renderModal(onClose = vi.fn()) {
  renderWithI18n(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <ManagedPostsImportModal
          open
          onClose={onClose}
          channelId="channel"
          mode="posts"
          onModeChange={vi.fn()}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
  fireEvent.paste(screen.getByRole("region", { name: /./ }), {
    clipboardData: { files: [], getData: () => json },
  });
  return onClose;
}

describe("managed posts import modal feedback", () => {
  it("shows a body loader without a progress toast, keeps data on error, closes on success", async () => {
    let reject!: (error: Error) => void;
    api.importManagedPostsJob.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    const onClose = renderModal();
    const submit = screen.getByRole("button", { name: /import posts/i });
    fireEvent.click(submit);
    expect(
      await screen.findByRole("status", { name: /processing/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(submit).toBeDisabled();
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => reject(new Error("Import unavailable")));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue(json);
    expect(
      screen.queryByRole("status", { name: /processing/i }),
    ).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    api.importManagedPostsJob.mockResolvedValueOnce({
      job: job({
        status: "FAILED",
        progress: { phase: "SAVING", completed: 0, total: 1, failed: 1 },
        failures: [
          {
            stepKey: "0",
            error: { code: "TELEGRAM_POST_SCHEDULE_IN_PAST" },
          },
        ],
      }),
      replayed: false,
    });
    api.fileImportOutcome.mockResolvedValueOnce({ done: [] });
    fireEvent.click(submit);
    expect(
      await screen.findByText(/Publication time must be in the future/),
    ).toBeInTheDocument();
    expect(submit).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).not.toHaveValue("");

    api.importManagedPostsJob.mockResolvedValueOnce({
      job: job(),
      replayed: false,
    });
    fireEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(api.importManagedPostsJob).toHaveBeenLastCalledWith(
      "channel",
      {
        postGroupId: null,
        rows: [expect.objectContaining({ title: "Post", text: "Body" })],
      },
      expect.any(String),
    );
  });

  it("may be closed as soon as the server has the file", async () => {
    api.importManagedPostsJob.mockResolvedValueOnce({
      job: job({ status: "RUNNING" }),
      replayed: false,
    });
    const onClose = renderModal();
    fireEvent.click(screen.getByRole("button", { name: /import posts/i }));
    expect(await screen.findByText(/You may close the window/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("says that a stopped import was stopped, not finished", async () => {
    api.importManagedPostsJob.mockResolvedValueOnce({
      job: job({
        status: "CANCELLED",
        progress: { phase: "SAVING", completed: 0, total: 1, failed: 0 },
      }),
      replayed: false,
    });
    api.fileImportOutcome.mockResolvedValueOnce({ done: [] });
    renderModal();
    fireEvent.click(screen.getByRole("button", { name: /import posts/i }));
    expect(
      await screen.findByText(/^Import stopped: 0 successful, 0 failed\./),
    ).toBeVisible();
    expect(screen.queryByText(/Import finished/)).toBeNull();
  });
});
