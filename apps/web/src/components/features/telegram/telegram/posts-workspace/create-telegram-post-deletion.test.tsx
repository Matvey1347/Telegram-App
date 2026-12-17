import { act, fireEvent, screen, waitFor } from "@testing-library/react";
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

describe("post deletion modal UX", () => {
  beforeEach(() => {
    api.deleteManagedPosts.mockReset();
    setProgress.mockReset();
  });

  it("waits with the body loader and no progress toast, then closes with one notice", async () => {
    const gate = deferred<unknown>();
    api.deleteManagedPosts.mockReturnValue(gate.promise);
    renderWithProviders(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("status", { name: /processing/i })).toBeInTheDocument();
    expect(setProgress).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    await act(async () =>
      gate.resolve({
        total: 2, successCount: 2, failedCount: 0, skippedCount: 0,
        results: [{ postId: "p1", success: true }, { postId: "p2", success: true }],
      }),
    );
    expect(await screen.findByText("telegram.posts.editor.deletedCount:2")).toBeInTheDocument();
    expect(screen.getByText("closed")).toBeInTheDocument();
  });

  it("keeps the modal open and shows one error when deletion fails", async () => {
    api.deleteManagedPosts.mockRejectedValue(new Error("Telegram refused"));
    renderWithProviders(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Telegram refused")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("status", { name: /processing/i })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText("closed")).not.toBeInTheDocument();
  });

  it("keeps the modal open when the API reports every post as failed", async () => {
    api.deleteManagedPosts.mockResolvedValue({
      total: 2, successCount: 0, failedCount: 2, skippedCount: 0,
      results: [{ postId: "p1", success: false, message: "Not allowed" }],
    });
    renderWithProviders(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Not allowed")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText("closed")).not.toBeInTheDocument();
  });
});
