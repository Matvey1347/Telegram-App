import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { ManagedPostsImportModal } from "./managed-posts-import-modal";

const api = vi.hoisted(() => ({
  importManagedPostsWithProgress: vi.fn(),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: {
    importManagedPostsWithProgress: api.importManagedPostsWithProgress,
    postGroupSummaries: vi.fn().mockResolvedValue([]),
    lookupManagedPosts: vi.fn().mockResolvedValue({ items: [] }),
  },
}));
vi.mock("./managed-posts-import-workspace", () => ({
  ManagedPostsImportWorkspace: () => <div data-testid="rows" />,
}));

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
    api.importManagedPostsWithProgress.mockReturnValueOnce(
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

    api.importManagedPostsWithProgress.mockImplementationOnce(
      async (_c, _p, onProgress) => {
        onProgress({ index: 0, status: "failed", error: "bad" }, 1, 1);
        return { createdCount: 0, skippedCount: 1, rows: [] };
      },
    );
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api.importManagedPostsWithProgress).toHaveBeenCalledTimes(2),
    );
    await waitFor(() => expect(submit).not.toBeDisabled());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue(json);

    api.importManagedPostsWithProgress.mockImplementationOnce(
      async (_c, _p, onProgress) => {
        onProgress({ index: 0, status: "created" }, 1, 1);
        return { createdCount: 1, skippedCount: 0, rows: [] };
      },
    );
    fireEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});
