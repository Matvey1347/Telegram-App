import { act, screen } from "@testing-library/react";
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
const invalidate = vi.fn().mockResolvedValue(undefined);

function Harness() {
  const [open, setOpen] = useState(true);
  const { deletePosts } = createTelegramPostDeletion({
    pushToast: vi.fn(),
    t: (key: string, vars?: Record<string, unknown>) =>
      vars?.count !== undefined ? `${key}:${vars.count}` : key,
    setProgress,
    clearProgress: vi.fn(),
    locale: "en",
    queryClient: { invalidateQueries: invalidate },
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

describe("post deletion (one-click, R268)", () => {
  beforeEach(() => {
    api.deleteManagedPosts.mockReset();
    setProgress.mockReset();
    invalidate.mockClear();
  });

  it("closes at once, no progress toast, then exactly one success notice", async () => {
    const gate = deferred<unknown>();
    api.deleteManagedPosts.mockReturnValue(gate.promise);
    renderWithProviders(<Harness />);
    expect(await screen.findByText("closed")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(setProgress).not.toHaveBeenCalled();

    await act(async () =>
      gate.resolve({
        total: 2, successCount: 2, failedCount: 0, skippedCount: 0,
        results: [{ postId: "p1", success: true }, { postId: "p2", success: true }],
      }),
    );
    expect(await screen.findAllByText("telegram.posts.editor.deletedCount:2")).toHaveLength(1);
    expect(screen.queryByText("common.deleted")).not.toBeInTheDocument();
    expect(api.deleteManagedPosts).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({
      queryKey: ["telegram-publication-schedules", "calendar", "dashboard"],
    }));
  });

  it("shows exactly one error notice when deletion fails", async () => {
    api.deleteManagedPosts.mockRejectedValue(new Error("Telegram refused"));
    renderWithProviders(<Harness />);
    expect(await screen.findAllByText("Telegram refused")).toHaveLength(1);
    expect(screen.queryByText("common.deleted")).not.toBeInTheDocument();
    expect(api.deleteManagedPosts).toHaveBeenCalledTimes(1);
  });

  it("shows exactly one error notice when the API reports every post as failed", async () => {
    api.deleteManagedPosts.mockResolvedValue({
      total: 2, successCount: 0, failedCount: 2, skippedCount: 0,
      results: [{ postId: "p1", success: false, message: "Not allowed" }],
    });
    renderWithProviders(<Harness />);
    expect(await screen.findAllByText("Not allowed")).toHaveLength(1);
    expect(screen.queryByText("common.deleted")).not.toBeInTheDocument();
    expect(api.deleteManagedPosts).toHaveBeenCalledTimes(1);
  });
});
