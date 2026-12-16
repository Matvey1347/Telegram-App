import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TelegramPostWorkspace } from "./telegram-post-workspace";

const state = vi.hoisted(() => ({
  batch: vi.fn(),
  slotGroup: false,
  runPlannerMutation: vi.fn(),
  mutate: vi.fn(),
  restoreFlags: { pending: false, valid: true },
  plannerBusy: false,
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: { mutatePostPlannerSlotsWithProgress: state.batch },
}));
vi.mock("@/components/features/telegram/telegram/telegram-posts-workspace-navigation", () => ({
  TelegramPostsPageTabHead: () => null,
  TelegramPostsViewNavigation: () => null,
}));
vi.mock("./telegram-calendar-import-modal", () => ({ TelegramCalendarImportModal: () => null }));
vi.mock("./telegram-post-calendar", () => ({ TelegramPostCalendar: () => null }));
vi.mock("./telegram-managed-post-editor", () => ({ TelegramManagedPostEditor: () => null }));
vi.mock("../managed-post-move-modal", () => ({ MovePostModal: () => null }));
vi.mock("./telegram-post-workspace-lazy-views", () => ({
  TelegramCustomEmojiPacksModal: () => null,
  AiPostingPage: () => null,
  TelegramPostPreview: () => null,
}));
vi.mock("./use-telegram-post-workspace", () => ({
  useTelegramPostWorkspace: () => {
    const [format, setFormat] = useState<{ id: string; name: string } | null>(
      state.slotGroup ? null : { id: "f1", name: "Quiz" },
    );
    const [slotGroup, setSlotGroup] = useState<unknown>(
      state.slotGroup ? { timePostIds: ["t1"], slots: [{ id: "s1" }] } : null,
    );
    const [revision, setRevision] = useState<Record<string, unknown> | null>({
      id: "r1", reason: "MANUAL", createdAt: "2026-01-01T00:00:00.000Z", text: "old", imageUrls: [],
    });
    const [confirmation, setConfirmation] = useState("");
    return {
      postView: "editor", channelTitle: "Chan", channelPhotoUrl: null, channelId: "c1",
      t: (key: string) => key, locale: "en", queryClient: {}, pushToast: vi.fn(),
      deletingPlannerFormat: format, setDeletingPlannerFormat: setFormat,
      deletingPlannerSlotGroup: slotGroup, setDeletingPlannerSlotGroup: setSlotGroup,
      runPlannerMutation: state.runPlannerMutation,
      autoPlannerBusy: state.plannerBusy,
      customEmojiPacksOpen: false, customEmojiPacks: {}, channels: [],
      deletingPost: null, bulkDeleteOpen: false, selectedPosts: [], movingPost: null,
      editing: { id: "p1", title: "Post" },
      restorePreviewRevision: revision, setRestorePreviewRevision: setRevision,
      restoreConfirmationValue: confirmation, setRestoreConfirmationValue: setConfirmation,
      restoreConfirmationValid: state.restoreFlags.valid,
      restorePostRevision: { isPending: state.restoreFlags.pending, mutate: state.mutate },
      effectiveCaptionLengthMax: 1024, effectiveMessageLengthMax: 4096,
    };
  },
}));

const props = { channelId: "c1" } as Parameters<typeof TelegramPostWorkspace>[0];
const loader = () => document.querySelector("[data-modal-loader]");

describe("TelegramPostWorkspace modal save UX", () => {
  beforeEach(() => {
    state.runPlannerMutation.mockReset();
    state.batch.mockReset();
    state.slotGroup = false;
    state.mutate.mockReset();
    state.restoreFlags = { pending: false, valid: true };
    state.plannerBusy = false;
  });

  it("shows the loader and disables the restore footer while restoring", () => {
    state.restoreFlags.pending = true;
    render(<TelegramPostWorkspace {...props} />);
    const dialogs = screen.getAllByRole("dialog");
    const restore = dialogs.find((dialog) => within(dialog).queryByText("telegram.posts.editor.restoreBackup"))!;
    expect(restore.querySelector("[data-modal-loader]")).not.toBeNull();
    expect(within(restore).getByRole("button", { name: "common.cancel" })).toBeDisabled();
    expect(within(restore).getByRole("button", { name: "telegram.posts.editor.restoreVersion" })).toBeDisabled();
  });

  it("starts the restore from the footer button once confirmed", () => {
    render(<TelegramPostWorkspace {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "telegram.posts.editor.restoreVersion" }));
    expect(state.mutate).toHaveBeenCalledTimes(1);
  });

  it("keeps the planner delete confirmation open when the delete fails and closes on success", async () => {
    state.runPlannerMutation.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<TelegramPostWorkspace {...props} />);
    const confirm = () => screen.getByRole("button", { name: "telegram.posts.calendar.deleteFormat" });
    fireEvent.click(confirm());
    await waitFor(() => expect(state.runPlannerMutation).toHaveBeenCalledTimes(1));
    expect(loader()).toBeNull();
    expect(confirm()).toBeEnabled();
    fireEvent.click(confirm());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "telegram.posts.calendar.deleteFormat" })).toBeNull(),
    );
  });

  it("keeps the slot delete confirmation open when part of the batch fails", async () => {
    state.slotGroup = true;
    state.batch.mockResolvedValue({ failedCount: 1, successCount: 0 });
    state.runPlannerMutation.mockImplementation(async (action: () => Promise<unknown>) => {
      try {
        await action();
        return true;
      } catch {
        return false;
      }
    });
    render(<TelegramPostWorkspace {...props} />);
    const confirm = () => screen.getByRole("button", { name: "telegram.posts.calendar.deleteSlot" });
    fireEvent.click(confirm());
    await waitFor(() => expect(state.batch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(state.runPlannerMutation).toHaveReturned());
    expect(confirm()).toBeEnabled();
    state.batch.mockResolvedValue({ failedCount: 0, successCount: 1 });
    fireEvent.click(confirm());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "telegram.posts.calendar.deleteSlot" })).toBeNull(),
    );
  });

  it("shows the loader on the planner delete confirmation while the planner is busy", () => {
    state.plannerBusy = true;
    render(<TelegramPostWorkspace {...props} />);
    const dialog = screen
      .getAllByRole("dialog")
      .find((item) => within(item).queryByRole("button", { name: "telegram.posts.calendar.deleteFormat" }))!;
    expect(dialog.querySelector("[data-modal-loader]")).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
  });
});
