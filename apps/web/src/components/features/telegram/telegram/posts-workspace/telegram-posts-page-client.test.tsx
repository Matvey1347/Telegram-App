import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { TelegramPostsPageClient } from "./telegram-posts-page-client";

const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/telegram-posts/channel/ai-posting",
  useSearchParams: () => navigation.params,
  useRouter: () => navigation.router,
}));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "UTC" }));
vi.mock("@/components/layout/v2/section-tabs", async (original) => ({
  ...await original<typeof import("@/components/layout/v2/section-tabs")>(), useIsV2: () => true,
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/features/telegram/telegram/telegram-posts-header-workflows", () => ({
  TelegramPostsHeaderWorkflows: () => <div>Import and replan</div>,
}));
vi.mock("./telegram-post-workspace", () => ({
  TelegramPostWorkspace: ({ channelId, newPostAt }: { channelId: string; newPostAt: string | null }) => (
    <div data-channel={channelId} data-new-post-at={newPostAt ?? ""}>Manual AI Posting</div>
  ),
}));
vi.mock("@/lib/api", () => ({
  telegramChannelsApi: { select: vi.fn(), customEmojiPacks: vi.fn(async () => ({ packs: [] })), managedPostsPage: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(telegramChannelsApi.select).mockResolvedValue([{ id: "channel", title: "Channel" }] as never);
  vi.mocked(telegramChannelsApi.managedPostsPage).mockResolvedValue({
    items: [{ id: "draft-26", title: "![📣](tg://emoji?id=5440660757194744323) Announcement", imageUrls: [] }],
  } as never);
});

function openPosts(query: string, channelId = "channel") {
  navigation.params = new URLSearchParams(query);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TelegramPostsPageClient routeChannelId={channelId} routePostView="ai-posting" />
    </QueryClientProvider>,
  );
}

it("links to the saved post editor without leaking markup in the title", async () => {
  openPosts("autopilotRunId=report-1");
  const draft = await screen.findByRole("link", { name: "Editor · 📣 Announcement" });
  screen.getByText("Post 1 of 1");
  expect(draft.getAttribute("href")).toBe("/telegram-posts/channel/editor?postId=draft-26");
  expect(telegramChannelsApi.managedPostsPage).toHaveBeenCalledWith(
    "channel", { autopilotRunId: "report-1", all: true },
  );
  expect(screen.queryByText("Manual AI Posting")).toBeNull();
});

it("shows an unavailable report without redirecting to a different channel", async () => {
  openPosts("autopilotRunId=report-1", "other-channel");
  await screen.findByText("Posts from this run are unavailable.");
  expect(navigation.router.replace).not.toHaveBeenCalled();
  expect(telegramChannelsApi.managedPostsPage).not.toHaveBeenCalled();
});

it("shows an unavailable state if the report has no accessible posts", async () => {
  vi.mocked(telegramChannelsApi.managedPostsPage).mockResolvedValue({ items: [] } as never);
  openPosts("autopilotRunId=report-1");
  await screen.findByText("Posts from this run are unavailable.");
  expect(screen.queryByText("Manual AI Posting")).toBeNull();
});

it("opens the regular AI Posting workspace without a report ID", async () => {
  openPosts("");
  await screen.findByText("Manual AI Posting");
  screen.getByText("Import and replan");
  expect(telegramChannelsApi.managedPostsPage).not.toHaveBeenCalled();
});

it("offers the summary when no channel can be selected for publishing", async () => {
  vi.mocked(telegramChannelsApi.select).mockResolvedValue([]);
  openPosts("", "");
  expect(await screen.findByRole("link", { name: "Summary" })).toHaveAttribute("href", "/telegram-posts/summary");
});

it("pages through all saved posts including the twelve scheduled ones", async () => {
  vi.mocked(telegramChannelsApi.managedPostsPage).mockResolvedValue({
    items: Array.from({ length: 13 }, (_, index) => ({
      id: `saved-${index}`,
      status: index < 12 ? "SCHEDULED" : "DRAFT",
      text: index === 0
        ? "![📣](tg://emoji?id=5440660757194744323) **News** [Source](https://example.test)\nFull caption ending"
        : `Saved post ${index + 1}`,
      imageUrls: index === 0 ? ["/first.jpg"] : [],
    })),
  } as never);
  openPosts("autopilotRunId=report-1");
  await screen.findByText("Post 1 of 13");
  expect(screen.queryByText("Import and replan")).toBeNull();
  expect(screen.queryByText("Saved post 2")).toBeNull();
  expect(screen.queryByText(/tg:\/\/emoji/)).toBeNull();
  screen.getByText(/📣/);
  screen.getByText(/Full caption ending/);
  expect(screen.getByRole("link", { name: "Source" })).toHaveAttribute("href", "https://example.test/");
  expect(document.querySelector('img[src*="first.jpg"]')).toBeTruthy();
  const previous = screen.getByRole("button", { name: "Previous post" });
  const next = screen.getByRole("button", { name: "Next post" });
  expect(previous).toBeDisabled();
  for (let i = 2; i <= 13; i++) {
    fireEvent.click(next);
    screen.getByText(`Saved post ${i}`);
  }
  screen.getByText("Post 13 of 13");
  expect(next).toBeDisabled();
  expect(screen.getByRole("link", { name: /Editor/ })).toHaveAttribute(
    "href", "/telegram-posts/channel/editor?postId=saved-12",
  );
  fireEvent.click(previous);
  screen.getByText("Post 12 of 13");
  expect(telegramChannelsApi.managedPostsPage).toHaveBeenCalledTimes(1);
});

it("keeps a failed report read separate from the regular workspace", async () => {
  vi.mocked(telegramChannelsApi.managedPostsPage).mockRejectedValue(new Error("Unavailable"));
  openPosts("autopilotRunId=report-1");
  await screen.findByText("Posts from this run are unavailable.");
  expect(screen.queryByText("Manual AI Posting")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});

const slotAt = "2026-12-22T10:00:00.000Z";

it.each([
  ["the slot's channel is not available", "other-channel", "other-channel"],
  ["the slot belongs to another channel", "other-channel", "channel"],
  ["the address names no channel", "channel", ""],
])("opens no editor when %s", async (_, slotChannel, routeChannel) => {
  openPosts(`create-new=post&create-channel=${slotChannel}&create-at=${slotAt}`, routeChannel);
  await screen.findByText(/Pick another channel/);
  expect(screen.queryByText("Manual AI Posting")).toBeNull();
  expect(navigation.router.replace).not.toHaveBeenCalled();
});

it("keeps the slot's channel next to its time when the post opens", async () => {
  openPosts(`create-new=post&create-channel=channel&create-at=${slotAt}`);
  await screen.findByText("Manual AI Posting");
  expect(navigation.router.replace).toHaveBeenLastCalledWith(
    `/telegram-posts/channel/editor?create-channel=channel&create-at=${encodeURIComponent(slotAt)}`,
  );
});

it("starts the post at the slot's time in its own channel", async () => {
  openPosts(`create-channel=channel&create-at=${slotAt}`);
  const workspace = await screen.findByText("Manual AI Posting");
  expect(workspace.dataset).toMatchObject({ channel: "channel", newPostAt: slotAt });
});

it("still falls back to an available channel when no slot was chosen", async () => {
  openPosts("create-new=post", "other-channel");
  await vi.waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith("/telegram-posts/channel/ai-posting?create-new=post"));
});
