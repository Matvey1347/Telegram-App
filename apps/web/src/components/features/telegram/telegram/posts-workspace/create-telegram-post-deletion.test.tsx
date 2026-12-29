import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDeleteModal } from "@/components/ui/confirm-delete-modal";
import { renderWithProviders } from "@/test/render-with-providers";
import { createTelegramPostDeletion } from "./create-telegram-post-deletion";

const api = vi.hoisted(() => ({ deleteManagedPosts: vi.fn(), byJob: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: { deleteManagedPosts: api.deleteManagedPosts },
}));
vi.mock("../use-posts-delete-job", () => ({
  usePostsDeleteJob: () => api.byJob,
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
const pushToast = vi.fn();
const reset = vi.fn();
const invalidate = vi.fn().mockResolvedValue(undefined);

function Harness({ targets = [posts[0]] }: { targets?: never[] }) {
  const [open, setOpen] = useState(true);
  // The editor and the selection as the workspace holds them.
  const [editing, setEditing] = useState<{ id: string } | null>({ id: "p1" });
  const [text, setText] = useState("");
  const [selectedPostIds, setSelectedPostIds] = useState(["p1", "p2"]);
  const { deletePosts } = createTelegramPostDeletion({
    pushToast,
    t: (key: string, vars?: Record<string, unknown>) =>
      vars?.title !== undefined ? `${key}:${vars.title}` : key,
    setProgress,
    clearProgress: vi.fn(),
    locale: "en",
    queryClient: { invalidateQueries: invalidate },
    localizedApiError: (error: unknown) => (error as Error).message,
    channelId: "c1",
    channelPhotoUrl: null,
    onPostSelect: vi.fn(),
    editing,
    selectedPostIds,
    setSelectedPostIds,
    reset: () => {
      reset();
      setEditing(null);
      setText("");
      setSelectedPostIds([]);
    },
  } as never);
  const state = (
    <>
      <p data-testid="editor">{`${editing?.id ?? "none"}|${text}`}</p>
      <p data-testid="selected">{selectedPostIds.join()}</p>
      <button
        onClick={() => {
          setEditing({ id: "p3" });
          setText("typed in p3");
          setSelectedPostIds(["p2", "p4"]);
        }}
      >
        open p3
      </button>
    </>
  );
  return open ? (
    <ConfirmDeleteModal
      open
      onClose={() => setOpen(false)}
      entityName="Two posts"
      label="Delete"
      onConfirm={() => deletePosts(targets)}
    />
  ) : (
    <>
      <p>closed</p>
      {state}
    </>
  );
}

describe("post deletion (one-click, R268)", () => {
  beforeEach(() => {
    api.deleteManagedPosts.mockReset();
    api.byJob.mockReset();
    pushToast.mockReset();
    reset.mockReset();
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
        total: 1, successCount: 1, failedCount: 0, skippedCount: 0,
        results: [{ postId: "p1", success: true }],
      }),
    );
    expect(await screen.findAllByText("telegram.posts.editor.deleted:First")).toHaveLength(1);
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
      total: 1, successCount: 0, failedCount: 1, skippedCount: 0,
      results: [{ postId: "p1", success: false, message: "Not allowed" }],
    });
    renderWithProviders(<Harness />);
    expect(await screen.findAllByText("Not allowed")).toHaveLength(1);
    expect(screen.queryByText("common.deleted")).not.toBeInTheDocument();
    expect(api.deleteManagedPosts).toHaveBeenCalledTimes(1);
  });

  it("hands several posts to a server job and forgets the ones that are gone", async () => {
    api.byJob.mockResolvedValue(undefined);
    renderWithProviders(<Harness targets={posts} />);
    expect(await screen.findByText("closed")).toBeInTheDocument();
    expect(api.byJob).toHaveBeenCalledWith(
      { postIds: ["p1", "p2"] },
      expect.any(Function),
    );
    expect(api.deleteManagedPosts).not.toHaveBeenCalled();
    // The shared job layer tells the outcome.
    expect(pushToast).not.toHaveBeenCalled();
    expect(screen.queryByText("common.deleted")).not.toBeInTheDocument();
    expect(reset).not.toHaveBeenCalled();

    act(() => api.byJob.mock.calls[0][1](new Set(["p1"])));
    expect(screen.getByTestId("editor")).toHaveTextContent("none|");
    // The one that was not deleted stays selected.
    expect(screen.getByTestId("selected")).toHaveTextContent(/^p2$/);
  });

  it("leaves the post that was opened while the job ran", async () => {
    api.byJob.mockResolvedValue(undefined);
    renderWithProviders(<Harness targets={posts} />);
    fireEvent.click(await screen.findByRole("button", { name: "open p3" }));
    act(() => api.byJob.mock.calls[0][1](new Set(["p1", "p2"])));
    expect(reset).not.toHaveBeenCalled();
    expect(screen.getByTestId("editor")).toHaveTextContent("p3|typed in p3");
    expect(screen.getByTestId("selected")).toHaveTextContent(/^p4$/);
  });

  it("closes a deleted post that was opened after the press", async () => {
    api.byJob.mockResolvedValue(undefined);
    renderWithProviders(<Harness targets={posts} />);
    fireEvent.click(await screen.findByRole("button", { name: "open p3" }));
    act(() => api.byJob.mock.calls[0][1](new Set(["p3"])));
    expect(screen.getByTestId("editor")).toHaveTextContent("none|");
  });

  it("says why the server did not take the job", async () => {
    api.byJob.mockRejectedValue(new Error("Channel is busy"));
    renderWithProviders(<Harness targets={posts} />);
    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith("Channel is busy", "error"),
    );
    expect(pushToast).toHaveBeenCalledTimes(1);
  });
});
