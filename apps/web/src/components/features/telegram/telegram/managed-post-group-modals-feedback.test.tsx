import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { AddPostsModal } from "./add-posts-to-group-modal";
import { GroupFormModal } from "./managed-post-group-form-modal";
import {
  PublishGroupModal,
  ResetGroupDraftsModal,
  ScheduleGroupModal,
} from "./managed-post-group-publication-modals";
import { MovePostModal } from "./managed-post-move-modal";

const api = vi.hoisted(() => ({
  moveManagedPost: vi.fn(),
  addPostsToGroup: vi.fn(),
  createPostGroup: vi.fn(),
  updatePostGroup: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: api,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function view(ui: ReactElement) {
  return renderWithI18n(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

type ModalProps = { onClose: () => void; onSubmit: () => Promise<void> };

const loader = () => screen.queryByRole("status", { name: /processing/i });

beforeEach(() => {
  Object.values(api).forEach((mock) => mock.mockReset());
});

describe("Telegram group modals: one save/action UX", () => {
  it("GroupFormModal: loader and disabled footer while saving, no Processing alert, then closes", async () => {
    const gate = deferred<{ id: string }>();
    api.createPostGroup.mockReturnValue(gate.promise);
    const onSaved = vi.fn().mockResolvedValue(undefined);
    view(
      <GroupFormModal
        value="new"
        channelId="c1"
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );
    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "Spring" },
    });
    const save = screen.getByRole("button", { name: "Save group" });
    fireEvent.click(save);

    expect(
      await screen.findByRole("status", { name: /processing/i }),
    ).toBeInTheDocument();
    expect(save).toBeDisabled();
    expect(screen.queryByText("Processing")).not.toBeInTheDocument();

    await act(async () => gate.resolve({ id: "g1" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: "g1" }));
    expect(loader()).not.toBeInTheDocument();
  });

  it("GroupFormModal: failure keeps the window open with the typed data, no loader", async () => {
    api.createPostGroup.mockRejectedValue(new Error("Title already used"));
    const onSaved = vi.fn();
    view(
      <GroupFormModal
        value="new"
        channelId="c1"
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );
    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "Spring" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save group" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Title already used",
    );
    expect(loader()).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getAllByRole("textbox")[0]).toHaveValue("Spring");
    expect(screen.getByRole("button", { name: "Save group" })).toBeEnabled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("AddPostsModal: failure keeps selection and window, success hands over to the parent", async () => {
    api.addPostsToGroup.mockRejectedValueOnce(new Error("Group is archived"));
    const onAdded = vi.fn().mockResolvedValue(undefined);
    view(
      <AddPostsModal
        group={{ id: "g1" } as never}
        posts={[
          {
            id: "p1",
            title: "First post",
            status: "DRAFT",
            groupId: null,
          } as never,
        ]}
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        loading={false}
        onClose={vi.fn()}
        onAdded={onAdded}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Add selected" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Group is archived",
    );
    expect(loader()).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(onAdded).not.toHaveBeenCalled();

    api.addPostsToGroup.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Add selected" }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
  });

  it("MovePostModal: no progress overlay, loader while moving, error keeps the chosen channel", async () => {
    const gate = deferred<unknown>();
    api.moveManagedPost.mockReturnValueOnce(gate.promise);
    const onMoved = vi.fn().mockResolvedValue(undefined);
    view(
      <MovePostModal
        post={{ id: "p1" } as never}
        channels={[{ id: "c2", title: "Target", photoUrl: null } as never]}
        sourceChannelId="c1"
        onClose={vi.fn()}
        onMoved={onMoved}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /target channel|select/i }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Target" }));
    fireEvent.click(screen.getByRole("button", { name: "Move post" }));

    expect(
      await screen.findByRole("status", { name: /processing/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Moving")).not.toBeInTheDocument();
    await act(async () => gate.reject(new Error("Target unavailable")));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Target unavailable",
    );
    expect(loader()).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onMoved).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Move post" })).toBeEnabled();
  });

  it("MovePostModal: a 200 answer with a failed post keeps the window open; a clean answer hands over", async () => {
    const failedItem = {
      action: "FAILED",
      success: false,
      skipped: false,
      error: "Channel is read-only",
    };
    api.moveManagedPost
      .mockResolvedValueOnce({
        total: 1,
        successCount: 0,
        failedCount: 1,
        skippedCount: 0,
        results: [failedItem],
      })
      .mockResolvedValueOnce({
        total: 1,
        successCount: 1,
        failedCount: 0,
        skippedCount: 0,
        results: [{ action: "MOVED", success: true, skipped: false }],
      });
    const onMoved = vi.fn().mockResolvedValue(undefined);
    view(
      <MovePostModal
        post={{ id: "p1" } as never}
        channels={[{ id: "c2", title: "Target", photoUrl: null } as never]}
        sourceChannelId="c1"
        onClose={vi.fn()}
        onMoved={onMoved}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /target channel|select/i }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Target" }));
    fireEvent.click(screen.getByRole("button", { name: "Move post" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Channel is read-only",
    );
    expect(onMoved).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Move post" }));
    await waitFor(() => expect(onMoved).toHaveBeenCalledTimes(1));
  });

  it("closes through the parent on success and shows one success alert (form, add posts, move)", async () => {
    api.createPostGroup.mockResolvedValue({ id: "g1" });
    api.addPostsToGroup.mockResolvedValue(undefined);
    api.moveManagedPost.mockResolvedValue({
      total: 1,
      successCount: 1,
      failedCount: 0,
      skippedCount: 0,
      results: [{ action: "MOVED", success: true, skipped: false }],
    });
    function Parent() {
      const [step, setStep] = useState<"form" | "add" | "move" | "done">(
        "form",
      );
      const next = (to: "add" | "move" | "done") => async () => setStep(to);
      if (step === "form")
        return (
          <GroupFormModal
            value="new"
            channelId="c1"
            onClose={vi.fn()}
            onSaved={next("add")}
          />
        );
      if (step === "add")
        return (
          <AddPostsModal
            group={{ id: "g1" } as never}
            posts={[
              {
                id: "p1",
                title: "First post",
                status: "DRAFT",
                groupId: null,
              } as never,
            ]}
            onPageChange={vi.fn()}
            onPageSizeChange={vi.fn()}
            loading={false}
            onClose={vi.fn()}
            onAdded={next("move")}
          />
        );
      if (step === "move")
        return (
          <MovePostModal
            post={{ id: "p1" } as never}
            channels={[{ id: "c2", title: "Target", photoUrl: null } as never]}
            sourceChannelId="c1"
            onClose={vi.fn()}
            onMoved={next("done")}
          />
        );
      return <p>closed</p>;
    }
    view(<Parent />);

    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "Spring" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save group" }));
    expect(await screen.findByText("Group saved")).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Add selected" }));
    expect(
      await screen.findByText("Posts added to the group"),
    ).toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole("button", { name: /target channel|select/i }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Target" }));
    fireEvent.click(screen.getByRole("button", { name: "Move post" }));
    expect(await screen.findByText("closed")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    [
      "PublishGroupModal",
      "Publish all",
      (props: ModalProps) => <PublishGroupModal open {...props} />,
    ],
    [
      "ScheduleGroupModal",
      "Schedule sequence",
      (props: ModalProps) => (
        <ScheduleGroupModal open group={{ posts: [] } as never} {...props} />
      ),
    ],
    [
      "ResetGroupDraftsModal",
      "Make all drafts",
      (props: ModalProps) => <ResetGroupDraftsModal open {...props} />,
    ],
  ])(
    "%s: loader while running, error keeps it open, success closes it",
    async (_name, action, render) => {
      const gate = deferred<void>();
      const onSubmit = vi
        .fn()
        .mockReturnValueOnce(gate.promise)
        .mockResolvedValueOnce(undefined);
      const onClose = vi.fn();
      view(render({ onClose, onSubmit }));
      const button = () =>
        screen.getAllByRole("button", { name: action }).at(-1)!;

      const primary = button();
      fireEvent.click(primary);
      expect(
        await screen.findByRole("status", { name: /processing/i }),
      ).toBeInTheDocument();
      expect(primary).toBeDisabled();
      await act(async () => gate.reject(new Error("Telegram refused")));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Telegram refused",
      );
      expect(loader()).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(button());
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    },
  );
});
