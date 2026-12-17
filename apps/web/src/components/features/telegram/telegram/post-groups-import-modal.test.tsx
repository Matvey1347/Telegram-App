import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PostGroupsImportModal } from "./post-groups-import-modal";

const api = vi.hoisted(() => ({
  importPostGroupsWithProgress: vi.fn(),
  select: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramChannelsApi: {
    importPostGroupsWithProgress: api.importPostGroupsWithProgress,
  },
  workspaceMembersApi: { select: api.select },
}));

describe("group import modal", () => {
  it("keeps data on failure, shows a body loader without a progress toast, and closes on success", async () => {
    let reject!: (error: Error) => void;
    api.importPostGroupsWithProgress.mockReturnValueOnce(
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
      "Import unavailable",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue(json);
    expect(
      screen.queryByRole("status", { name: /processing/i }),
    ).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    api.importPostGroupsWithProgress.mockResolvedValueOnce({
      successCount: 0,
      failedCount: 1,
      results: [{ index: 0, success: false }],
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api.importPostGroupsWithProgress).toHaveBeenCalledTimes(2),
    );
    expect(await screen.findByText(/0.*1/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue(json);
    api.importPostGroupsWithProgress.mockResolvedValueOnce({
      successCount: 1,
      failedCount: 0,
    });
    fireEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("keeps only unsuccessful groups for a safe retry after a partial import", async () => {
    api.importPostGroupsWithProgress.mockResolvedValueOnce({
      successCount: 1,
      failedCount: 1,
      results: [
        { index: 0, success: true },
        { index: 1, success: false },
      ],
    });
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
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes after a successful import even when refreshing the list fails", async () => {
    api.importPostGroupsWithProgress.mockResolvedValueOnce({
      successCount: 1,
      failedCount: 0,
      results: [],
    });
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
    expect(await screen.findByText(/Refresh the page/)).toBeInTheDocument();
  });
});
