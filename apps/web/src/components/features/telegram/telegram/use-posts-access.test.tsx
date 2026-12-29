import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { ManagedPostSelectionActions } from "./managed-post-selection-actions";
import { TelegramManagedPostEditor } from "./posts-workspace/telegram-managed-post-editor";
import { TelegramPostCalendarDay } from "./posts-workspace/telegram-post-calendar-day";
import { TelegramPostsViewNavigation } from "./telegram-posts-workspace-navigation";

const auth = vi.hoisted(() => ({ access: undefined as undefined | { isOwner: boolean; permissionKeys: string[] } }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: auth.access } }) }));
vi.mock("./managed-post-export-button", () => ({ ManagedPostExportButton: () => <button>Export</button> }));
vi.mock("./reset-channel-scheduled-posts-button", () => ({ ResetChannelScheduledPostsButton: () => <button>Reset to drafts</button> }));
vi.mock("./calendar-manual-scheduler-panel", () => ({ CalendarManualSchedulerPanel: () => <p>Scheduler</p> }));
vi.mock("./posts-workspace/telegram-post-workspace-lazy-views", () => ({
  TelegramPostPreview: ({ onTextChange }: { onTextChange: unknown }) => <p>{onTextChange ? "Preview editable" : "Preview read-only"}</p>,
}));
vi.mock("./posts-workspace/telegram-draft-editor", () => ({ TelegramDraftEditor: () => <p>Editor form</p> }));

const t = (key: string) => key;
const post = { id: "p", title: "News", status: "SCHEDULED", scheduledAt: "2026-12-29T09:00:00.000Z" };
const editor = (editing: object | null) => ({
  t, channelId: "c", editing, editingMeta: editing, posts: { data: [post] }, pendingPostSaves: [], originFilteredPosts: [post],
  visiblePosts: [post], visiblePendingPostSaves: [], groupedPendingPostSaves: { ungrouped: [] }, savingPostIds: [], selectedPostIds: ["p"],
  orderedSidebarSections: [{ key: "ungrouped", posts: [post], pendingPosts: [] }], collapsedGroupIds: [], selectedPosts: [post],
  statusTab: "SCHEDULED", postSearch: "", customEmojiPacks: {}, textEditorRef: { current: null }, locale: "en", workspaceTimezone: "UTC",
}) as never;
const day = {
  t, locale: "en", selectedCalendarItems: [], calendarSchedulablePosts: [], calendarBatchSelectedPosts: [],
  calendarFilteredSchedulablePosts: [], calendarBatchSelectedPostIds: [], availableCalendarScheduleSlots: [], calendarPostSearch: "", calendarBatchPlan: { assignments: [], invalidPostIds: [], duplicatePostIds: [] },
} as never;

const VIEW = ["posts.view"];
const allow = (permissionKeys: string[]) => { auth.access = { isOwner: false, permissionKeys }; };

describe("post actions by right", () => {
  beforeEach(() => { auth.access = undefined; });

  it.each([["while the access loads", undefined], ["for a viewer", VIEW]])("shows posts without a form or write buttons %s", (_, keys) => {
    if (keys) allow(keys);
    renderWithI18n(<TelegramManagedPostEditor model={editor(post)} />);
    expect(screen.getByText("Preview read-only")).toBeInTheDocument();
    expect(screen.queryByText("Editor form")).toBeNull();
    expect(screen.getByText("News")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    for (const name of [/moveNamed/, /deleteNamed/, /delete/i, "Reset to drafts"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("keeps the form and every row action for a content manager", () => {
    allow([...VIEW, "posts.create", "posts.editAny", "posts.deleteAny", "posts.schedule", "posts.publish"]);
    renderWithI18n(<TelegramManagedPostEditor model={editor(post)} />);
    expect(screen.getByText("Preview editable")).toBeInTheDocument();
    expect(screen.getByText("Editor form")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /moveNamed/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /deleteNamed/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset to drafts" })).toBeInTheDocument();
  });

  it("opens an empty form by the create right, a saved post by the edit right", () => {
    allow(["posts.create"]);
    const { unmount } = renderWithI18n(<TelegramManagedPostEditor model={editor(null)} />);
    expect(screen.getByText("Editor form")).toBeInTheDocument();
    unmount();
    renderWithI18n(<TelegramManagedPostEditor model={editor(post)} />);
    expect(screen.queryByText("Editor form")).toBeNull();
  });

  it.each([[VIEW, 0], [["posts.schedule"], 1]])("offers scheduling on the calendar by %j", (keys, count) => {
    allow(keys);
    renderWithI18n(<TelegramPostCalendarDay model={day} />);
    expect(screen.queryAllByText("Scheduler")).toHaveLength(count);
  });

  it.each([[VIEW, 0], [["posts.schedule"], 0], [["posts.create"], 1], [["posts.editAny"], 1]])("offers AI Posting by %j", (keys, count) => {
    allow(keys);
    renderWithI18n(<TelegramPostsViewNavigation view="calendar" onViewChange={vi.fn()} labels={{ editor: "Editor", calendar: "Calendar", "ai-posting": "AI Posting" }} />);
    expect(screen.queryAllByText("AI Posting")).toHaveLength(count);
    expect(screen.getByText("Calendar")).toBeInTheDocument();
  });

  it("deletes selected posts only with the delete right", () => {
    allow(["posts.editAny"]);
    renderWithI18n(<ManagedPostSelectionActions channelId="c" channelTitle="C" posts={[]} busy={false} onDelete={vi.fn()} />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
