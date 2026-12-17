import { act, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDeleteModal } from "@/components/ui/confirm-delete-modal";
import { renderWithProviders } from "@/test/render-with-providers";
import { createTelegramPostDeletion } from "./create-telegram-post-deletion";

const api = vi.hoisted(() => ({ deleteManagedPosts: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: { deleteManagedPosts: api.deleteManagedPosts },
}));

const posts = [
  { id: "p1", title: "First", status: "PUBLISHED" },
  { id: "p2", title: "Second", status: "PUBLISHED" },
] as never[];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const setProgress = vi.fn();

function Harness() {
  const [open, setOpen] = useState(true);
  const { deletePosts } = createTelegramPostDeletion({
    pushToast: vi.fn(),
    t: (key: string, vars?: Record<string, unknown>) =>
      vars?.count !== undefined ? `${key}:${vars.count}` : key,
    setProgress,
    clearProgress: vi.fn(),
    locale: "en",
    queryClient: { invalidateQueries: vi.fn().mockResolvedValue(undefined) },
    localizedApiError: (error: unknown) => (error as Error).message,
    channelId: "c1",
    channelPhotoUrl: null,
    onPostSelect: vi.fn(),
    editing: null,
    setSelectedPostIds: vi.fn(),
    reset: vi.fn(),
  } as never);
  return open ? (
    <ConfirmDeleteModal
      open
      onClose={() => setOpen(false)}
      entityName="Two posts"
      label="Delete"
      onConfirm={() => deletePosts(posts)}
    />
  ) : (
    <p>closed</p>
  );
}

describe("one-click post deletion", () => {
  beforeEach(() => {
    api.deleteManagedPosts.mockReset();
    setProgress.mockReset();
  });

  it("starts immediately without a progress toast and reports success", async () => {
    const gate = deferred<unknown>();
    api.deleteManagedPosts.mockReturnValue(gate.promise);
    renderWithProviders(<Harness />);
    await waitFor(() => expect(api.deleteManagedPosts).toHaveBeenCalledWith("c1", ["p1", "p2"]));
    expect(screen.getByText("closed")).toBeInTheDocument();
    expect(setProgress).not.toHaveBeenCalled();

    await act(async () =>
      gate.resolve({
        total: 2, successCount: 2, failedCount: 0, skippedCount: 0,
        results: [{ postId: "p1", success: true }, { postId: "p2", success: true }],
      }),
    );
    expect(await screen.findByText("telegram.posts.editor.deletedCount:2")).toBeInTheDocument();
    expect(screen.getByText("closed")).toBeInTheDocument();
  });

  it("closes immediately and reports a deletion error", async () => {
    api.deleteManagedPosts.mockRejectedValue(new Error("Telegram refused"));
    renderWithProviders(<Harness />);
    expect(await screen.findByText("Telegram refused")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("status", { name: /processing/i })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("closed")).toBeInTheDocument();
  });

  it("reports an error when the API rejects every post", async () => {
    api.deleteManagedPosts.mockResolvedValue({
      total: 2, successCount: 0, failedCount: 2, skippedCount: 0,
      results: [{ postId: "p1", success: false, message: "Not allowed" }],
    });
    renderWithProviders(<Harness />);
    expect(await screen.findByText("Not allowed")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("closed")).toBeInTheDocument();
  });
});
